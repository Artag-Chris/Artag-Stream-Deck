export class CameraLivePlayer {
  private activeWs: WebSocket | null = null;
  private activePc: RTCPeerConnection | null = null;
  private watchdogTimer: ReturnType<typeof setInterval> | null = null;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private playerToken = 0;

  stop(container?: HTMLElement | null): void {
    this.playerToken++;
    if (this.watchdogTimer) {
      clearInterval(this.watchdogTimer);
      this.watchdogTimer = null;
    }
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.activeWs) {
      try {
        this.activeWs.onopen = null;
        this.activeWs.onmessage = null;
        this.activeWs.onerror = null;
        this.activeWs.onclose = null;
        this.activeWs.close();
      } catch {
        // ignore close errors
      }
      this.activeWs = null;
    }
    if (this.activePc) {
      try {
        this.activePc.ontrack = null;
        this.activePc.onicecandidate = null;
        this.activePc.onconnectionstatechange = null;
        this.activePc.getSenders().forEach((s) => s.track?.stop());
        this.activePc.getReceivers().forEach((r) => r.track?.stop());
        this.activePc.close();
      } catch {
        // ignore close errors
      }
      this.activePc = null;
    }

    const scope = container || document;
    scope.querySelectorAll<HTMLVideoElement>('.cam-live-video').forEach((v) => {
      try {
        v.pause();
        v.srcObject = null;
      } catch {
        // ignore cleanup errors
      }
    });
    scope.querySelectorAll<HTMLImageElement>('.cam-live-img').forEach((img) => {
      img.src = '';
    });
    scope.querySelectorAll<HTMLIFrameElement>('.cam-live-iframe').forEach((ifr) => {
      ifr.src = 'about:blank';
    });
  }

  startCanvasMjpeg(wsUrl: string, canvas: HTMLCanvasElement, badge: HTMLElement): void {
    this.stop();
    const myToken = ++this.playerToken;
    const ctx = canvas.getContext('2d');
    let lastFrameAt = Date.now();
    let decoding = false;

    const connectWs = () => {
      if (this.playerToken !== myToken || !canvas.isConnected) return;
      if (this.activeWs) {
        try {
          this.activeWs.onclose = null;
          this.activeWs.close();
        } catch {
          // ignore
        }
        this.activeWs = null;
      }

      badge.textContent = '● CONECTANDO MJPEG...';
      let ws: WebSocket;
      try {
        ws = new WebSocket(wsUrl);
      } catch {
        this.reconnectTimer = setTimeout(connectWs, 2000);
        return;
      }

      ws.binaryType = 'arraybuffer';
      this.activeWs = ws;

      ws.onopen = () => {
        if (this.playerToken !== myToken) {
          ws.close();
          return;
        }
        lastFrameAt = Date.now();
        ws.send(JSON.stringify({ type: 'mjpeg' }));
      };

      ws.onmessage = (ev) => {
        if (this.playerToken !== myToken || !(ev.data instanceof ArrayBuffer)) return;
        lastFrameAt = Date.now();
        if (decoding) return;
        decoding = true;

        const blob = new Blob([ev.data], { type: 'image/jpeg' });
        createImageBitmap(blob)
          .then((bmp) => {
            if (this.playerToken === myToken && ctx && canvas.isConnected) {
              if (canvas.width !== bmp.width || canvas.height !== bmp.height) {
                canvas.width = bmp.width;
                canvas.height = bmp.height;
              }
              ctx.drawImage(bmp, 0, 0, canvas.width, canvas.height);
              badge.textContent = '● EN VIVO (MJPEG)';
            }
            bmp.close();
          })
          .catch(() => {
            // skip corrupted frame and keep previous valid frame
          })
          .finally(() => {
            decoding = false;
          });
      };

      ws.onclose = () => {
        if (this.playerToken !== myToken || !canvas.isConnected) return;
        badge.textContent = '↻ Reconectando...';
        if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
        this.reconnectTimer = setTimeout(connectWs, 1200);
      };

      ws.onerror = () => {
        try {
          ws.close();
        } catch {
          // ignore
        }
      };
    };

    connectWs();

    this.watchdogTimer = setInterval(() => {
      if (this.playerToken !== myToken || !canvas.isConnected) {
        this.stop();
        return;
      }
      if (Date.now() - lastFrameAt > 4000) {
        lastFrameAt = Date.now();
        connectWs();
      }
    }, 2000);
  }

  startNativeWebrtc(wsUrl: string, video: HTMLVideoElement, badge: HTMLElement): void {
    this.stop();
    const myToken = ++this.playerToken;
    let lastVideoTime = -1;
    let lastProgressAt = Date.now();

    const connectRtc = () => {
      if (this.playerToken !== myToken || !video.isConnected) return;

      if (this.activeWs) {
        try {
          this.activeWs.onclose = null;
          this.activeWs.close();
        } catch {
          // ignore
        }
        this.activeWs = null;
      }
      if (this.activePc) {
        try {
          this.activePc.onconnectionstatechange = null;
          this.activePc.close();
        } catch {
          // ignore
        }
        this.activePc = null;
      }

      badge.textContent = '● CONECTANDO WEBRTC...';
      lastVideoTime = -1;
      lastProgressAt = Date.now();

      let ws: WebSocket;
      try {
        ws = new WebSocket(wsUrl);
      } catch {
        this.reconnectTimer = setTimeout(connectRtc, 2000);
        return;
      }
      this.activeWs = ws;

      const pc = new RTCPeerConnection({
        iceServers: [{ urls: 'stun:stun.l.google.com:19302' }],
      });
      this.activePc = pc;
      pc.addTransceiver('video', { direction: 'recvonly' });

      pc.onicecandidate = (ev) => {
        if (this.playerToken !== myToken) return;
        if (ev.candidate && ws.readyState === WebSocket.OPEN) {
          ws.send(JSON.stringify({ type: 'webrtc/candidate', value: ev.candidate.candidate }));
        }
      };

      pc.ontrack = (ev) => {
        if (this.playerToken !== myToken || !video.isConnected) return;
        const stream = ev.streams[0] || new MediaStream([ev.track]);
        video.srcObject = stream;
        video.muted = true;
        video.play().catch(() => {});
        lastProgressAt = Date.now();
        badge.textContent = '● EN VIVO (WebRTC)';
      };

      pc.onconnectionstatechange = () => {
        if (this.playerToken !== myToken) return;
        if (pc.connectionState === 'connected') {
          badge.textContent = '● EN VIVO (WebRTC)';
          if (this.activeWs === ws) {
            try {
              ws.onclose = null;
              ws.close();
            } catch {
              // ignore
            }
            this.activeWs = null;
          }
        } else if (pc.connectionState === 'failed' || pc.connectionState === 'disconnected') {
          badge.textContent = '↻ Reconectando WebRTC...';
          if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
          this.reconnectTimer = setTimeout(connectRtc, 1500);
        }
      };

      ws.onopen = async () => {
        if (this.playerToken !== myToken) return;
        try {
          const offer = await pc.createOffer();
          await pc.setLocalDescription(offer);
          if (ws.readyState === WebSocket.OPEN && offer.sdp) {
            ws.send(JSON.stringify({ type: 'webrtc/offer', value: offer.sdp }));
          }
        } catch {
          // watchdog will retry
        }
      };

      ws.onmessage = (ev) => {
        if (this.playerToken !== myToken || typeof ev.data !== 'string') return;
        try {
          const msg = JSON.parse(ev.data) as { type?: string; value?: string };
          if (msg.type === 'webrtc/answer' && msg.value) {
            void pc.setRemoteDescription({ type: 'answer', sdp: msg.value }).catch(() => {});
          } else if (msg.type === 'webrtc/candidate' && msg.value) {
            void pc.addIceCandidate({ candidate: msg.value, sdpMid: '0' }).catch(() => {});
          }
        } catch {
          // ignore malformed signaling message
        }
      };

      ws.onclose = () => {
        if (this.playerToken !== myToken || !video.isConnected) return;
        if (pc.connectionState !== 'connected' && pc.connectionState !== 'connecting') {
          if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
          this.reconnectTimer = setTimeout(connectRtc, 1800);
        }
      };
    };

    connectRtc();

    this.watchdogTimer = setInterval(() => {
      if (this.playerToken !== myToken || !video.isConnected) {
        this.stop();
        return;
      }
      const ct = video.currentTime;
      if (ct > 0 && ct !== lastVideoTime) {
        lastVideoTime = ct;
        lastProgressAt = Date.now();
        badge.textContent = '● EN VIVO (WebRTC)';
      } else if (Date.now() - lastProgressAt > 5500) {
        lastProgressAt = Date.now();
        badge.textContent = '↻ Reconectando WebRTC...';
        connectRtc();
      }
    }, 2200);
  }
}
