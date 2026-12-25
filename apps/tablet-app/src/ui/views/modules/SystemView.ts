import type { AppStore } from '../../../application/AppStore';
import { ICONS } from '../../icons';
import '../../styles/remote-desktop.css';
import '../../styles/system.css';
import '../../styles/system-extras.css';
import { ControlsTab, renderControlsPane } from './system/ControlsTab';
import { FilesTab, renderFilesPane } from './system/FilesTab';
import { HardwareTab, renderHudPane, renderStatusPane } from './system/HardwareTab';
import { RemoteDesktopOverlay } from './system/RemoteDesktopOverlay';
import { ScreenshotsTab, renderScreenshotsPane } from './system/ScreenshotsTab';
import type { SystemTab } from './system/systemUtils';

export class SystemViewController {
  private root: HTMLElement | null = null;
  private activeTab: SystemTab = 'controls';
  private readonly controlsTab = new ControlsTab();
  private readonly hardwareTab = new HardwareTab();
  private readonly screenshotsTab = new ScreenshotsTab();
  private readonly filesTab = new FilesTab();
  private readonly remoteDesktop = new RemoteDesktopOverlay();

  mount(container: HTMLElement, store: AppStore): void {
    this.activeTab = 'controls';
    this.screenshotsTab.closeLightbox();
    this.remoteDesktop.close();

    container.innerHTML = `
      <div class="sys-view">
        <div class="yt-subbar">
          <button class="back-btn" id="sysBackBtn">
            <span class="btn-svg">${ICONS.back}</span>
            <span>Módulos</span>
          </button>

          <div class="sys-tab-switcher">
            <button class="st-tab active" data-sys-tab="controls" id="sysTabControls">Controles</button>
            <button class="st-tab" data-sys-tab="captures" id="sysTabCaptures">Capturas</button>
            <button class="st-tab" data-sys-tab="files" id="sysTabFiles">Archivos</button>
            <button class="st-tab" data-sys-tab="status" id="sysTabStatus">Estado</button>
            <button class="st-tab" data-sys-tab="hud" id="sysTabHud">HUD</button>
          </div>

          <div class="yt-subbar-actions">
            <button class="chip-btn" id="sysRefreshBtn">
              <span class="btn-svg">${ICONS.refresh}</span>
              <span>Actualizar</span>
            </button>
          </div>
        </div>

        ${renderControlsPane()}
        ${renderStatusPane()}
        ${renderHudPane()}
        ${renderScreenshotsPane()}
        ${renderFilesPane()}
      </div>
    `;

    this.root = container;

    container.querySelector('#sysBackBtn')?.addEventListener('click', () => store.goHome());
    container.querySelector('#sysRefreshBtn')?.addEventListener('click', () => {
      store.triggerAction('system', 'refresh_hardware');
    });

    container.querySelectorAll<HTMLButtonElement>('[data-sys-tab]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.activeTab = (btn.dataset.sysTab as SystemTab) || 'controls';
        this.syncTabs();
        if (this.activeTab === 'files') {
          void this.filesTab.ensureLoaded();
        } else if (this.activeTab === 'captures') {
          void this.screenshotsTab.load(true);
        }
      });
    });

    this.controlsTab.mount(container, store, {
      onOpenFiles: () => {
        this.activeTab = 'files';
        this.syncTabs();
        void this.filesTab.ensureLoaded();
      },
      onTakeScreenshot: () => {
        void this.screenshotsTab.takeScreenshot(() => {
          this.activeTab = 'captures';
          this.syncTabs();
        });
      },
      onOpenRemoteDesktop: () => {
        void this.remoteDesktop.open(store);
      },
    });

    this.screenshotsTab.mount(container, store, () => {
      this.activeTab = 'captures';
      this.syncTabs();
    });

    this.filesTab.mount(container, store);

    this.syncTabs();
    this.update(store);
  }

  unmount(): void {
    this.controlsTab.unmount();
    this.screenshotsTab.unmount();
    this.filesTab.unmount();
    this.remoteDesktop.close();
    this.root = null;
  }

  update(store: AppStore): void {
    if (!this.root) return;
    if (store.getState().activeView !== 'system') {
      this.screenshotsTab.closeLightbox();
      this.remoteDesktop.close();
      return;
    }
    this.screenshotsTab.render();
    this.controlsTab.update(this.root, store);
    this.hardwareTab.update(this.root, store);
  }

  private syncTabs(): void {
    if (!this.root) return;
    this.root.querySelector('#sysTabControls')?.classList.toggle('active', this.activeTab === 'controls');
    this.root.querySelector('#sysTabCaptures')?.classList.toggle('active', this.activeTab === 'captures');
    this.root.querySelector('#sysTabFiles')?.classList.toggle('active', this.activeTab === 'files');
    this.root.querySelector('#sysTabStatus')?.classList.toggle('active', this.activeTab === 'status');
    this.root.querySelector('#sysTabHud')?.classList.toggle('active', this.activeTab === 'hud');

    this.root.querySelector('#sysPaneControls')?.classList.toggle('active', this.activeTab === 'controls');
    this.root.querySelector('#sysPaneCaptures')?.classList.toggle('active', this.activeTab === 'captures');
    this.root.querySelector('#sysPaneFiles')?.classList.toggle('active', this.activeTab === 'files');
    this.root.querySelector('#sysPaneStatus')?.classList.toggle('active', this.activeTab === 'status');
    this.root.querySelector('#sysPaneHud')?.classList.toggle('active', this.activeTab === 'hud');
  }
}
