export function buildObsViewerHtml(basePath: string): string {
  return `<!doctype html>
<html lang="es">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>Artag OBS Cam</title>
  <style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    html, body { width: 100%; height: 100%; background: #000; overflow: hidden; font-family: system-ui, sans-serif; }
    img { width: 100%; height: 100%; object-fit: cover; display: block; }
    .waiting {
      position: fixed; inset: 0; display: flex; flex-direction: column;
      align-items: center; justify-content: center; gap: 10px;
      color: rgba(255,255,255,0.65); background: #09090b; font-size: 16px;
    }
    .dot { width: 10px; height: 10px; border-radius: 50%; background: #f59e0b; animation: pulse 1.2s infinite; }
    @keyframes pulse { 0%,100% { opacity: 0.4; } 50% { opacity: 1; } }
    .hidden { display: none !important; }
  </style>
</head>
<body>
  <img id="feed" alt="" src="${basePath}/stream.mjpg" />
  <div id="waiting" class="waiting hidden">
    <span class="dot"></span>
    <span>Esperando señal de Cámara OBS...</span>
  </div>
  <script>
    const feed = document.getElementById('feed');
    const waiting = document.getElementById('waiting');
    let retryTimer = null;
    function scheduleReload() {
      waiting.classList.remove('hidden');
      if (retryTimer) return;
      retryTimer = setTimeout(() => {
        retryTimer = null;
        feed.src = '${basePath}/stream.mjpg?t=' + Date.now();
      }, 1500);
    }
    feed.addEventListener('load', () => waiting.classList.add('hidden'));
    feed.addEventListener('error', scheduleReload);
    setInterval(async () => {
      try {
        const res = await fetch('${basePath}/status', { cache: 'no-store' });
        const st = await res.json();
        if (st.active) waiting.classList.add('hidden');
        else waiting.classList.remove('hidden');
      } catch {}
    }, 2000);
  </script>
</body>
</html>`;
}

export function buildObsDashboardHtml(): string {
  return `<!doctype html>
<html lang="es">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>Artag OBS Cams — URLs para OBS</title>
  <style>
    * { box-sizing: border-box; }
    body { margin: 0; padding: 24px; background: #090d16; color: #f8fafc; font-family: system-ui, sans-serif; }
    h1 { margin: 0 0 6px; font-size: 22px; }
    .sub { color: #94a3b8; font-size: 14px; margin-bottom: 20px; }
    .grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(340px, 1fr)); gap: 16px; }
    .card { background: #111827; border: 1px solid #1f2937; border-radius: 14px; overflow: hidden; display: flex; flex-direction: column; }
    .card.active { border-color: #10b981; }
    .preview { aspect-ratio: 16/9; background: #000; display: flex; align-items: center; justify-content: center; color: #64748b; font-size: 13px; }
    .preview img { width: 100%; height: 100%; object-fit: cover; display: block; }
    .body { padding: 14px; display: flex; flex-direction: column; gap: 10px; }
    .title { display: flex; justify-content: space-between; align-items: center; gap: 8px; }
    .badge { font-size: 11px; padding: 3px 8px; border-radius: 999px; background: #1f2937; color: #cbd5e1; }
    .badge.on { background: rgba(16,185,129,.2); color: #6ee7b7; }
    .url-row { display: flex; gap: 6px; align-items: center; }
    code { flex: 1; background: #020617; border: 1px solid #1e293b; border-radius: 8px; padding: 7px 9px; font-size: 12px; color: #e2e8f0; overflow-x: auto; white-space: nowrap; }
    button, a.btn { background: #1e293b; color: #f8fafc; border: 1px solid #334155; border-radius: 8px; padding: 7px 10px; font-size: 12px; cursor: pointer; text-decoration: none; white-space: nowrap; }
    button:hover, a.btn:hover { background: #334155; }
    button.primary { background: #059669; border-color: #10b981; }
    .empty { padding: 32px; text-align: center; background: #111827; border: 1px dashed #334155; border-radius: 14px; color: #94a3b8; }
    .toast { position: fixed; bottom: 20px; right: 20px; background: #059669; color: #fff; padding: 10px 14px; border-radius: 10px; font-size: 13px; display: none; }
  </style>
</head>
<body>
  <h1>Artag Stream Deck — Cámaras para OBS</h1>
  <div class="sub">Copia en 1 clic la URL para <strong>Browser Source</strong> (MJPEG) o <strong>Fuente multimedia</strong> (<code>.ts</code> H.264 HW) en OBS Studio.</div>
  <div id="grid" class="grid"></div>
  <div id="toast" class="toast">URL copiada</div>
  <script>
    const origin = location.origin;
    const grid = document.getElementById('grid');
    const toast = document.getElementById('toast');
    function copy(text) {
      navigator.clipboard.writeText(text).then(() => {
        toast.textContent = 'Copiada: ' + text;
        toast.style.display = 'block';
        setTimeout(() => toast.style.display = 'none', 2200);
      });
    }
    async function refresh() {
      try {
        const res = await fetch('/api/obs-cam/status', { cache: 'no-store' });
        const data = await res.json();
        const mjpegList = Array.isArray(data.streams) ? data.streams : [];
        const h264List = Array.isArray(data.h264Streams) ? data.h264Streams : [];
        if (!mjpegList.length && !h264List.length) {
          grid.innerHTML = '<div class="empty">Aún no hay cámaras transmitiendo. Enciende una desde <strong>Cámaras &amp; Sensor → Director de Cámaras</strong> en tu celular o tablet.</div>';
          return;
        }
        const mjpegHtml = mjpegList.map((s) => {
          const viewUrl = origin + '/api/obs-cam/' + encodeURIComponent(s.camId) + '/view';
          const mjpegUrl = origin + '/api/obs-cam/' + encodeURIComponent(s.camId) + '/stream.mjpg';
          const snapUrl = '/api/obs-cam/' + encodeURIComponent(s.camId) + '/snapshot.jpg?t=' + Date.now();
          const info = s.width && s.height ? (s.width + '×' + s.height + ' • ' + s.fps + ' fps • ' + s.bitrateKbps + ' kbps') : 'Sin señal';
          return '<div class="card ' + (s.active ? 'active' : '') + '">'
            + '<div class="preview">' + (s.active ? '<img src="' + snapUrl + '" alt="" />' : 'Cámara apagada • esperando señal...') + '</div>'
            + '<div class="body">'
            + '<div class="title"><strong>' + (s.deviceName || s.camId) + ' (MJPEG)</strong><span class="badge ' + (s.active ? 'on' : '') + '">' + (s.active ? '● EN VIVO' : 'Offline') + '</span></div>'
            + '<div style="font-size:12px;color:#94a3b8;">' + info + '</div>'
            + '<div class="url-row"><code>' + viewUrl + '</code><button class="primary" onclick="copy(\\'' + viewUrl + '\\')">Copiar Browser</button></div>'
            + '<div class="url-row"><code>' + mjpegUrl + '</code><button onclick="copy(\\'' + mjpegUrl + '\\')">Copiar MJPEG</button></div>'
            + '<div class="url-row"><a class="btn" href="' + viewUrl + '" target="_blank">Abrir en vivo ↗</a></div>'
            + '</div></div>';
        }).join('');
        const h264Html = h264List.map((s) => {
          const tsUrl = origin + '/api/obs-cam/' + encodeURIComponent(s.camId) + '/stream.ts';
          const h264Url = origin + '/api/obs-cam/' + encodeURIComponent(s.camId) + '/stream.h264';
          const previewUrl = '/api/obs-cam/' + encodeURIComponent(s.camId) + '/h264/preview.jpg?t=' + Date.now();
          const mb = ((s.bytesReceived || 0) / (1024 * 1024)).toFixed(1);
          const info = s.width && s.height ? (s.width + '×' + s.height + ' • ' + s.fps + ' fps • ' + s.bitrateKbps + ' kbps • ' + mb + ' MB') : 'Sin señal';
          return '<div class="card ' + (s.active ? 'active' : '') + '">'
            + '<div class="preview">' + (s.active ? '<img src="' + previewUrl + '" alt="" onerror="this.style.opacity=0.2" />' : 'H.264 apagada • esperando señal...') + '</div>'
            + '<div class="body">'
            + '<div class="title"><strong>' + (s.deviceName || s.camId) + ' (H.264 HW)</strong><span class="badge ' + (s.active ? 'on' : '') + '">' + (s.active ? '● H.264 VIVO' : 'Offline') + '</span></div>'
            + '<div style="font-size:12px;color:#94a3b8;">' + info + '</div>'
            + '<div class="url-row"><code>' + tsUrl + '</code><button class="primary" onclick="copy(\\'' + tsUrl + '\\')">Copiar OBS (.ts)</button></div>'
            + '<div class="url-row"><code>' + h264Url + '</code><button onclick="copy(\\'' + h264Url + '\\')">Copiar Raw .h264</button></div>'
            + '</div></div>';
        }).join('');
        grid.innerHTML = h264Html + mjpegHtml;
      } catch (e) {
        grid.innerHTML = '<div class="empty">No se pudo leer /api/obs-cam/status</div>';
      }
    }
    refresh();
    setInterval(refresh, 3000);
  </script>
</body>
</html>`;
}
