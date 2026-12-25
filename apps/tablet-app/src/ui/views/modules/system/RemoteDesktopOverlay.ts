import type { AppStore } from '../../../../application/AppStore';

export class RemoteDesktopOverlay {
  private deskEl: HTMLElement | null = null;
  private storeRef: AppStore | null = null;
  private deskTimer: number | null = null;
  private deskKeyHandler: ((e: KeyboardEvent) => void) | null = null;
  private deskObjectUrl: string | null = null;
  private deskLoaded = false;
  private deskStatusMode: 'live' | 'loading' | 'error' = 'loading';
  private deskNoticeUntil = 0;
  private deskLastNx = 0.5;
  private deskLastNy = 0.5;
  private deskMoveInFlight = false;
  private deskPendingMove: { nx: number; ny: number } | null = null;
  private deskLastMoveSent = 0;
  private deskPointer: {
    pointerId: number;
    startX: number;
    startY: number;
    startNx: number;
    startNy: number;
    dragging: boolean;
    longPress: boolean;
    timer: number;
  } | null = null;
  private deskPendingTap: {
    timer: number;
    nx: number;
    ny: number;
    clientX: number;
    clientY: number;
    time: number;
  } | null = null;

  async open(store: AppStore): Promise<void> {
    if (this.deskEl) return;
    this.storeRef = store;
    this.buildOverlay();
    this.setStatus('Mostrando el escritorio del PC...', 'loading');
    try {
      await store.triggerAction('system', 'minimize_all', undefined, true);
    } catch {
      // Intenta mostrar la vista en vivo aunque falle minimizar
    }
    if (!this.deskEl) return;
    this.scheduleFrame(80);
  }

  close(): void {
    if (this.deskTimer != null) {
      window.clearTimeout(this.deskTimer);
      this.deskTimer = null;
    }
    if (this.deskPointer?.timer) {
      window.clearTimeout(this.deskPointer.timer);
    }
    this.deskPointer = null;
    if (this.deskPendingTap) {
      window.clearTimeout(this.deskPendingTap.timer);
      this.deskPendingTap = null;
    }
    this.deskMoveInFlight = false;
    this.deskPendingMove = null;
    this.deskLastMoveSent = 0;
    if (this.deskKeyHandler) {
      document.removeEventListener('keydown', this.deskKeyHandler);
      this.deskKeyHandler = null;
    }
    if (this.deskObjectUrl) {
      try {
        URL.revokeObjectURL(this.deskObjectUrl);
      } catch {
        // ignore
      }
      this.deskObjectUrl = null;
    }
    this.deskEl?.remove();
    this.deskEl = null;
    this.storeRef = null;
    this.deskLoaded = false;
    this.deskStatusMode = 'loading';
    this.deskNoticeUntil = 0;
  }

  private buildOverlay(): void {
    const overlay = document.createElement('div');
    overlay.className = 'desk-overlay';
    overlay.id = 'remoteDesktopOverlay';
    overlay.innerHTML = `
      <div class="desk-shell" role="dialog" aria-modal="true" aria-label="Escritorio remoto del PC">
        <div class="desk-head">
          <div class="desk-title">
            <span class="desk-dot" id="deskDot"></span>
            <strong>Escritorio del PC</strong>
            <span class="desk-status" id="deskStatusText">Conectando...</span>
          </div>
          <div class="desk-head-actions">
            <button type="button" class="modal-btn" id="deskMinimizeBtn">Mostrar escritorio</button>
            <button type="button" class="modal-btn" id="deskRefreshBtn">Actualizar</button>
            <button type="button" class="modal-btn primary" id="deskCloseBtn">Cerrar</button>
          </div>
        </div>
        <div class="desk-stage" id="deskStage">
          <img class="desk-frame" id="deskFrameImg" alt="Escritorio del PC en vivo" draggable="false" />
          <div class="desk-placeholder" id="deskPlaceholder">Conectando con el escritorio del PC...</div>
        </div>
        <div class="desk-foot">
          <div class="desk-hint">
            Toca para seleccionar · Doble toque para abrir · Mantén pulsado para clic derecho ·
            Arrastra para mover o seleccionar en el escritorio
          </div>
          <div class="desk-tools">
            <button type="button" class="desk-tool-btn" id="deskTypeBtn">⌨ Escribir</button>
            <button type="button" class="desk-tool-btn" data-desk-key="enter">Enter</button>
            <button type="button" class="desk-tool-btn" data-desk-key="esc">Esc</button>
            <button type="button" class="desk-tool-btn" data-desk-key="tab">Tab</button>
            <button type="button" class="desk-tool-btn" data-desk-key="backspace">⌫</button>
            <button type="button" class="desk-tool-btn" data-desk-key="delete">Supr</button>
            <button type="button" class="desk-tool-btn" data-desk-key="f2">F2</button>
            <button type="button" class="desk-tool-btn" data-desk-key="f5">F5</button>
            <button type="button" class="desk-tool-btn" data-desk-key="ctrl_a">Ctrl+A</button>
            <button type="button" class="desk-tool-btn" data-desk-key="ctrl_c">Copiar</button>
            <button type="button" class="desk-tool-btn" data-desk-key="ctrl_v">Pegar</button>
            <button type="button" class="desk-tool-btn" data-desk-scroll="120">Rueda ↑</button>
            <button type="button" class="desk-tool-btn" data-desk-scroll="-120">Rueda ↓</button>
          </div>
        </div>
      </div>
    `;

    overlay.addEventListener('contextmenu', (e) => e.preventDefault());
    overlay.querySelector('#deskCloseBtn')?.addEventListener('click', () => this.close());
    overlay.querySelector('#deskMinimizeBtn')?.addEventListener('click', () => {
      void this.storeRef?.triggerAction('system', 'minimize_all', undefined, true);
    });
    overlay.querySelector('#deskRefreshBtn')?.addEventListener('click', () => {
      this.setStatus('Actualizando vista...', 'loading');
      const ph = overlay.querySelector<HTMLElement>('#deskPlaceholder');
      if (ph && !this.deskLoaded) {
        ph.classList.remove('hidden');
        ph.textContent = 'Actualizando escritorio...';
      }
      this.scheduleFrame(0);
    });
    overlay.querySelector('#deskTypeBtn')?.addEventListener('click', () => {
      const text = prompt('Texto para escribir en el PC (se envía a la ventana activa):');
      if (text) void this.sendInput({ type: 'text', text });
    });
    overlay.querySelectorAll<HTMLButtonElement>('[data-desk-key]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const key = btn.dataset.deskKey;
        if (key) void this.sendInput({ type: 'key', key });
      });
    });
    overlay.querySelectorAll<HTMLButtonElement>('[data-desk-scroll]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const delta = Number(btn.dataset.deskScroll || '0');
        if (delta) {
          void this.sendInput({
            type: 'scroll',
            x: this.deskLastNx,
            y: this.deskLastNy,
            delta,
          });
        }
      });
    });

    const img = overlay.querySelector<HTMLImageElement>('#deskFrameImg');
    if (img) this.bindImage(img);

    this.deskKeyHandler = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        this.close();
      }
    };
    document.addEventListener('keydown', this.deskKeyHandler);

    document.body.appendChild(overlay);
    this.deskEl = overlay;
    this.deskLoaded = false;
    this.deskStatusMode = 'loading';
    this.deskNoticeUntil = 0;
    this.deskLastNx = 0.5;
    this.deskLastNy = 0.5;
  }

  private bindImage(img: HTMLImageElement): void {
    img.addEventListener('pointerdown', (e) => {
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      if (this.deskPointer) return;
      e.preventDefault();
      const pos = this.pointerToNorm(img, e.clientX, e.clientY);
      this.deskLastNx = pos.nx;
      this.deskLastNy = pos.ny;

      const state = {
        pointerId: e.pointerId,
        startX: e.clientX,
        startY: e.clientY,
        startNx: pos.nx,
        startNy: pos.ny,
        dragging: false,
        longPress: false,
        timer: 0,
      };
      state.timer = window.setTimeout(() => {
        if (this.deskPointer !== state || state.dragging || state.longPress) return;
        state.longPress = true;
        try {
          navigator.vibrate?.(24);
        } catch {
          // ignore
        }
        void this.sendInput({
          type: 'rightclick',
          button: 'right',
          x: state.startNx,
          y: state.startNy,
        });
      }, 480);
      this.deskPointer = state;
      try {
        img.setPointerCapture(e.pointerId);
      } catch {
        // algunos WebView no soportan captura de puntero
      }
    });

    img.addEventListener('pointermove', (e) => {
      const st = this.deskPointer;
      if (!st || st.pointerId !== e.pointerId) return;
      const pos = this.pointerToNorm(img, e.clientX, e.clientY);
      this.deskLastNx = pos.nx;
      this.deskLastNy = pos.ny;
      if (!st.dragging && !st.longPress) {
        const dist = Math.hypot(e.clientX - st.startX, e.clientY - st.startY);
        if (dist > 10) {
          st.dragging = true;
          window.clearTimeout(st.timer);
          if (this.deskPendingTap) {
            const tap = this.deskPendingTap;
            window.clearTimeout(tap.timer);
            this.deskPendingTap = null;
            void this.sendInput({
              type: 'click',
              button: 'left',
              x: tap.nx,
              y: tap.ny,
            });
          }
          void this.sendInput({
            type: 'down',
            button: 'left',
            x: st.startNx,
            y: st.startNy,
          });
        }
      }
      if (st.dragging) this.queueMove(pos.nx, pos.ny);
    });

    const finish = (e: PointerEvent, cancelled: boolean) => {
      const st = this.deskPointer;
      if (!st || st.pointerId !== e.pointerId) return;
      window.clearTimeout(st.timer);
      this.deskPointer = null;
      try {
        img.releasePointerCapture(e.pointerId);
      } catch {
        // ignore
      }
      const pos = cancelled
        ? { nx: this.deskLastNx, ny: this.deskLastNy }
        : this.pointerToNorm(img, e.clientX, e.clientY);
      this.deskLastNx = pos.nx;
      this.deskLastNy = pos.ny;

      if (st.longPress) return;
      if (st.dragging) {
        this.deskPendingMove = null;
        void this.sendInput({ type: 'up', button: 'left', x: pos.nx, y: pos.ny });
        return;
      }
      if (!cancelled) {
        const now = Date.now();
        const pending = this.deskPendingTap;
        const isDouble =
          !!pending &&
          now - pending.time <= 340 &&
          Math.hypot(e.clientX - pending.clientX, e.clientY - pending.clientY) <= 32;
        if (pending) {
          window.clearTimeout(pending.timer);
          this.deskPendingTap = null;
          if (!isDouble) {
            void this.sendInput({
              type: 'click',
              button: 'left',
              x: pending.nx,
              y: pending.ny,
            });
          }
        }
        if (isDouble) {
          void this.sendInput({
            type: 'doubleclick',
            button: 'left',
            x: pos.nx,
            y: pos.ny,
          });
        } else {
          const tap = {
            timer: 0,
            nx: pos.nx,
            ny: pos.ny,
            clientX: e.clientX,
            clientY: e.clientY,
            time: now,
          };
          tap.timer = window.setTimeout(() => {
            if (this.deskPendingTap !== tap) return;
            this.deskPendingTap = null;
            void this.sendInput({
              type: 'click',
              button: 'left',
              x: tap.nx,
              y: tap.ny,
            });
          }, 240);
          this.deskPendingTap = tap;
        }
      }
    };
    img.addEventListener('pointerup', (e) => finish(e, false));
    img.addEventListener('pointercancel', (e) => finish(e, true));
    img.addEventListener('dragstart', (e) => e.preventDefault());
    img.addEventListener('contextmenu', (e) => e.preventDefault());
  }

  private pointerToNorm(
    img: HTMLImageElement,
    clientX: number,
    clientY: number
  ): { nx: number; ny: number } {
    const rect = img.getBoundingClientRect();
    const nw = img.naturalWidth || 16;
    const nh = img.naturalHeight || 9;
    if (!rect.width || !rect.height) return { nx: this.deskLastNx, ny: this.deskLastNy };
    const scale = Math.min(rect.width / nw, rect.height / nh);
    const dw = nw * scale;
    const dh = nh * scale;
    const left = rect.left + (rect.width - dw) / 2;
    const top = rect.top + (rect.height - dh) / 2;
    const nx = Math.max(0, Math.min(1, (clientX - left) / dw));
    const ny = Math.max(0, Math.min(1, (clientY - top) / dh));
    return { nx, ny };
  }

  private setStatus(text: string, mode: 'live' | 'loading' | 'error'): void {
    this.deskStatusMode = mode;
    if (!this.deskEl) return;
    const status = this.deskEl.querySelector<HTMLElement>('#deskStatusText');
    if (status) status.textContent = text;
    const dot = this.deskEl.querySelector<HTMLElement>('#deskDot');
    if (dot) {
      dot.classList.toggle('live', mode === 'live');
      dot.classList.toggle('error', mode === 'error');
    }
  }

  private showNotice(message: string): void {
    if (!this.deskEl) return;
    this.deskNoticeUntil = Date.now() + 2600;
    this.setStatus(message, 'error');
    window.setTimeout(() => {
      if (!this.deskEl || Date.now() < this.deskNoticeUntil) return;
      if (this.deskLoaded) this.setStatus('En vivo · toca para seleccionar', 'live');
      else this.setStatus('Conectando...', 'loading');
    }, 2700);
  }

  private showFatal(message: string): void {
    if (!this.deskEl) return;
    this.setStatus(message, 'error');
    const ph = this.deskEl.querySelector<HTMLElement>('#deskPlaceholder');
    if (ph && !this.deskLoaded) {
      ph.classList.remove('hidden');
      ph.textContent = `${message} · Reintentando...`;
    }
  }

  private scheduleFrame(delay: number): void {
    if (!this.deskEl) return;
    if (this.deskTimer != null) window.clearTimeout(this.deskTimer);
    this.deskTimer = window.setTimeout(() => {
      this.deskTimer = null;
      void this.fetchFrame();
    }, delay);
  }

  private async fetchFrame(): Promise<void> {
    if (!this.deskEl || !this.storeRef) return;
    const base = this.storeRef.getServerMediaUrl('/api/desktop/frame');
    if (!base) {
      this.showFatal('Sin conexión con el PC');
      this.scheduleFrame(2000);
      return;
    }
    const sep = base.includes('?') ? '&' : '?';
    try {
      const res = await fetch(`${base}${sep}_=${Date.now()}`, { cache: 'no-store' });
      if (!res.ok) {
        let msg = 'No se pudo obtener la imagen del escritorio del PC';
        try {
          const data = (await res.json()) as { error?: unknown };
          if (typeof data.error === 'string' && data.error) msg = data.error;
        } catch {
          // respuesta sin JSON
        }
        throw new Error(msg);
      }
      const blob = await res.blob();
      if (!this.deskEl) return;
      const img = this.deskEl.querySelector<HTMLImageElement>('#deskFrameImg');
      if (!img) return;
      const objUrl = URL.createObjectURL(blob);
      const previous = this.deskObjectUrl;
      this.deskObjectUrl = objUrl;
      img.src = objUrl;
      if (previous) {
        window.setTimeout(() => {
          try {
            URL.revokeObjectURL(previous);
          } catch {
            // ignore
          }
        }, 1200);
      }
      this.deskLoaded = true;
      this.deskEl.querySelector('#deskPlaceholder')?.classList.add('hidden');
      if (Date.now() >= this.deskNoticeUntil && this.deskStatusMode !== 'live') {
        this.setStatus('En vivo · toca para seleccionar', 'live');
      }
      this.scheduleFrame(150);
    } catch (err) {
      if (!this.deskEl) return;
      this.showFatal(err instanceof Error ? err.message : 'Escritorio del PC no disponible');
      this.scheduleFrame(1800);
    }
  }

  private async sendInput(payload: Record<string, unknown>): Promise<void> {
    if (!this.storeRef) return;
    const res = await this.storeRef.triggerActionQuiet('system', 'desktop_input', payload);
    if (!res.ok && this.deskEl) {
      this.showNotice(res.error || 'No se pudo controlar el escritorio');
    }
  }

  private queueMove(nx: number, ny: number): void {
    if (!this.storeRef) return;
    const now = Date.now();
    if (this.deskMoveInFlight || now - this.deskLastMoveSent < 36) {
      this.deskPendingMove = { nx, ny };
      return;
    }
    this.deskMoveInFlight = true;
    this.deskLastMoveSent = now;
    void this.storeRef
      .triggerActionQuiet('system', 'desktop_input', { type: 'move', x: nx, y: ny })
      .catch(() => {})
      .finally(() => {
        this.deskMoveInFlight = false;
        const pending = this.deskPendingMove;
        if (pending && this.deskEl) {
          this.deskPendingMove = null;
          this.queueMove(pending.nx, pending.ny);
        }
      });
  }
}
