(() => {
  function getVideo() {
    return document.querySelector('video.html5-main-video') || document.querySelector('video');
  }

  function getVideoId() {
    const url = new URL(window.location.href);
    if (url.pathname === '/watch') {
      return url.searchParams.get('v');
    }
    if (url.pathname.startsWith('/shorts/')) {
      return url.pathname.split('/')[2] || null;
    }
    return null;
  }

  function getTitle() {
    const h1 =
      document.querySelector('h1.ytd-watch-metadata yt-formatted-string') ||
      document.querySelector('h1.title yt-formatted-string') ||
      document.querySelector('ytd-reel-video-renderer[is-active] h2');
    const txt = h1?.textContent?.trim();
    if (txt) return txt;
    return document.title.replace(/ - YouTube$/, '').trim() || 'YouTube';
  }

  function getChannel() {
    const el =
      document.querySelector('#owner #channel-name a') ||
      document.querySelector('ytd-channel-name a') ||
      document.querySelector('#upload-info #channel-name');
    return el?.textContent?.trim() || 'YouTube';
  }

  function collectState() {
    const video = getVideo();
    const videoId = getVideoId();
    const isTheater = !!document.querySelector('ytd-watch-flexy[theater]');
    const ccBtn = document.querySelector('.ytp-subtitles-button');
    const captionsEnabled = ccBtn?.getAttribute('aria-pressed') === 'true';

    return {
      tabOpen: true,
      playing: video ? !video.paused && !video.ended : false,
      title: getTitle(),
      channel: getChannel(),
      thumbnail: videoId ? `https://i.ytimg.com/vi/${videoId}/mqdefault.jpg` : '',
      videoId,
      url: window.location.href,
      volume: video ? Math.round(video.volume * 100) : 100,
      muted: video ? video.muted : false,
      currentTime: video && Number.isFinite(video.currentTime) ? Math.floor(video.currentTime) : 0,
      duration: video && Number.isFinite(video.duration) ? Math.floor(video.duration) : 0,
      isFullscreen: !!document.fullscreenElement,
      isTheater,
      captionsEnabled,
    };
  }

  function pushState() {
    try {
      chrome.runtime.sendMessage({
        type: 'yt:state_update',
        state: collectState(),
      });
    } catch {
      // Extension context may be invalidated after reload
    }
  }

  function executeCommand(command, payload = {}) {
    const video = getVideo();

    switch (command) {
      case 'play_pause': {
        if (!video) return { ok: false, error: 'No hay reproductor activo en YouTube' };
        if (video.paused) {
          video.play().catch(() => {});
        } else {
          video.pause();
        }
        return { ok: true, data: { message: video.paused ? 'Pausado' : 'Reproduciendo', state: collectState() } };
      }

      case 'next': {
        const btn = document.querySelector('.ytp-next-button');
        if (btn) {
          btn.click();
          return { ok: true, data: { message: 'Siguiente video', state: collectState() } };
        }
        return { ok: false, error: 'No hay siguiente video disponible' };
      }

      case 'previous': {
        const btn = document.querySelector('.ytp-prev-button');
        if (btn && btn.getAttribute('aria-disabled') !== 'true') {
          btn.click();
          return { ok: true, data: { message: 'Video anterior', state: collectState() } };
        }
        if (video && video.currentTime > 4) {
          video.currentTime = 0;
          return { ok: true, data: { message: 'Video reiniciado', state: collectState() } };
        }
        window.history.back();
        return { ok: true, data: { message: 'Volviendo al video anterior', state: collectState() } };
      }

      case 'seek_forward': {
        if (!video) return { ok: false, error: 'No hay video activo' };
        const secs = Number(payload.seconds || 10);
        video.currentTime = Math.min(video.duration || video.currentTime + secs, video.currentTime + secs);
        return { ok: true, data: { message: `+${secs}s`, state: collectState() } };
      }

      case 'seek_backward': {
        if (!video) return { ok: false, error: 'No hay video activo' };
        const secs = Number(payload.seconds || 10);
        video.currentTime = Math.max(0, video.currentTime - secs);
        return { ok: true, data: { message: `-${secs}s`, state: collectState() } };
      }

      case 'volume_up': {
        if (!video) return { ok: false, error: 'No hay video activo' };
        const step = Number(payload.step || 10) / 100;
        video.muted = false;
        video.volume = Math.min(1, Math.round((video.volume + step) * 100) / 100);
        return { ok: true, data: { message: `Volumen ${Math.round(video.volume * 100)}%`, state: collectState() } };
      }

      case 'volume_down': {
        if (!video) return { ok: false, error: 'No hay video activo' };
        const step = Number(payload.step || 10) / 100;
        video.volume = Math.max(0, Math.round((video.volume - step) * 100) / 100);
        return { ok: true, data: { message: `Volumen ${Math.round(video.volume * 100)}%`, state: collectState() } };
      }

      case 'volume_set': {
        if (!video) return { ok: false, error: 'No hay video activo' };
        const vol = Math.max(0, Math.min(100, Number(payload.volume ?? 100)));
        video.volume = vol / 100;
        if (vol > 0 && video.muted) video.muted = false;
        return { ok: true, data: { message: `Volumen ${vol}%`, state: collectState() } };
      }

      case 'mute_toggle': {
        if (!video) return { ok: false, error: 'No hay video activo' };
        video.muted = !video.muted;
        return { ok: true, data: { message: video.muted ? 'Silenciado' : 'Audio activado', state: collectState() } };
      }

      case 'fullscreen_toggle': {
        const btn = document.querySelector('.ytp-fullscreen-button');
        if (btn) {
          btn.click();
          return { ok: true, data: { message: 'Pantalla completa alternada', state: collectState() } };
        }
        return { ok: false, error: 'Botón de pantalla completa no encontrado' };
      }

      case 'theater_toggle': {
        const btn = document.querySelector('.ytp-size-button');
        if (btn) {
          btn.click();
          return { ok: true, data: { message: 'Modo cine alternado', state: collectState() } };
        }
        return { ok: false, error: 'Botón de modo cine no encontrado' };
      }

      case 'captions_toggle': {
        const btn = document.querySelector('.ytp-subtitles-button');
        if (btn) {
          btn.click();
          return { ok: true, data: { message: 'Subtítulos alternados', state: collectState() } };
        }
        return { ok: false, error: 'Subtítulos no disponibles en este video' };
      }

      default:
        return { ok: false, error: `Comando no soportado: ${command}` };
    }
  }

  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (msg?.type === 'yt:get_state') {
      sendResponse({ ok: true, state: collectState() });
      return true;
    }

    if (msg?.type === 'yt:command') {
      const result = executeCommand(msg.command, msg.payload);
      sendResponse(result);
      setTimeout(pushState, 120);
      return true;
    }

    return false;
  });

  // Periodic live state sync + SPA navigation observer
  setInterval(pushState, 1500);
  window.addEventListener('yt-navigate-finish', () => setTimeout(pushState, 300));
  document.addEventListener('fullscreenchange', () => setTimeout(pushState, 100));
  setTimeout(pushState, 500);
})();
