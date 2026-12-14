const BRIDGE_URLS = ['ws://127.0.0.1:3030/ws/bridge', 'ws://localhost:3030/ws/bridge'];
const YOUTUBE_URL_PATTERN = '*://*.youtube.com/*';

let ws = null;
let urlIndex = 0;
let reconnectTimer = null;
let heartbeatTimer = null;

function setBadge(connected) {
  try {
    chrome.action.setBadgeText({ text: connected ? 'ON' : 'OFF' });
    chrome.action.setBadgeBackgroundColor({ color: connected ? '#22c55e' : '#ef4444' });
  } catch {
    // ignore
  }
}

function startHeartbeat() {
  stopHeartbeat();
  heartbeatTimer = setInterval(() => {
    if (ws && ws.readyState === WebSocket.OPEN) {
      send({ type: 'bridge:event', channel: 'system', event: 'heartbeat', payload: { ts: Date.now() } });
    }
  }, 20000);
}

function stopHeartbeat() {
  if (heartbeatTimer) {
    clearInterval(heartbeatTimer);
    heartbeatTimer = null;
  }
}

function connect() {
  if (ws && (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING)) {
    return;
  }

  const url = BRIDGE_URLS[urlIndex % BRIDGE_URLS.length];
  urlIndex++;

  try {
    ws = new WebSocket(url);
  } catch {
    setBadge(false);
    scheduleReconnect();
    return;
  }

  const socket = ws;

  socket.onopen = () => {
    if (ws !== socket) return;
    clearTimeout(reconnectTimer);
    setBadge(true);
    startHeartbeat();
    send({
      type: 'bridge:hello',
      browser: navigator.userAgent,
      version: '2.0.1',
    });
    syncActiveYouTubeTab();
  };

  socket.onmessage = async (event) => {
    try {
      const msg = JSON.parse(event.data);
      if (msg.type === 'bridge:command') {
        await handleCommand(msg);
      }
    } catch {
      // Ignore invalid messages
    }
  };

  socket.onclose = () => {
    if (ws !== socket) return;
    ws = null;
    stopHeartbeat();
    setBadge(false);
    scheduleReconnect();
  };

  socket.onerror = () => {
    try {
      socket.close();
    } catch {}
  };
}

function scheduleReconnect() {
  clearTimeout(reconnectTimer);
  reconnectTimer = setTimeout(connect, 2500);
}

function send(obj) {
  if (ws && ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify(obj));
  }
}

let selectedTabId = null;

async function listYouTubeTabs() {
  const tabs = await chrome.tabs.query({ url: YOUTUBE_URL_PATTERN });
  return tabs
    .filter((t) => t.id !== undefined)
    .map((t) => ({
      tabId: t.id,
      windowId: t.windowId ?? 0,
      title: (t.title || 'YouTube').replace(/\s*-\s*YouTube$/i, '').trim() || 'YouTube',
      active: Boolean(t.active),
      audible: Boolean(t.audible),
    }));
}

async function findYouTubeTab() {
  const tabs = await chrome.tabs.query({ url: YOUTUBE_URL_PATTERN });
  if (tabs.length === 0) return null;
  if (selectedTabId !== null) {
    const chosen = tabs.find((t) => t.id === selectedTabId);
    if (chosen) return chosen;
    selectedTabId = null;
  }
  const audible = tabs.find((t) => t.audible);
  if (audible) return audible;
  const active = tabs.find((t) => t.active);
  return active || tabs[0];
}

async function focusTab(tab) {
  await chrome.tabs.update(tab.id, { active: true });
  if (tab.windowId !== undefined) {
    await chrome.windows.update(tab.windowId, { focused: true });
  }
}

async function sendToTab(tabId, message) {
  try {
    return await chrome.tabs.sendMessage(tabId, message);
  } catch {
    return null;
  }
}

async function syncActiveYouTubeTab() {
  const [tab, allTabs] = await Promise.all([findYouTubeTab(), listYouTubeTabs()]);
  if (!tab) {
    send({
      type: 'bridge:event',
      channel: 'youtube',
      event: 'state',
      payload: { tabOpen: false, tabs: [], activeTabId: null },
    });
    return;
  }
  const res = await sendToTab(tab.id, { type: 'yt:get_state' });
  if (res?.state) {
    send({
      type: 'bridge:event',
      channel: 'youtube',
      event: 'state',
      payload: { ...res.state, tabOpen: true, tabs: allTabs, activeTabId: tab.id },
    });
  }
}

async function handleCommand(msg) {
  const { requestId, target, command, payload } = msg;

  if (target === 'browser') {
    try {
      if (command === 'close_all_tabs') {
        const tabs = await chrome.tabs.query({});
        const ids = tabs.map((t) => t.id).filter((id) => id !== undefined);
        // Leave a clean new tab open so the browser stays responsive if desired, or close all
        await chrome.tabs.create({ url: 'chrome://newtab', active: true });
        if (ids.length > 0) {
          await chrome.tabs.remove(ids);
        }
        send({ type: 'bridge:response', requestId, ok: true, data: { closed: ids.length } });
        return;
      }

      if (command === 'close_other_tabs') {
        const tabs = await chrome.tabs.query({ currentWindow: true });
        const ids = tabs
          .filter((t) => !t.active && !t.pinned)
          .map((t) => t.id)
          .filter((id) => id !== undefined);
        if (ids.length > 0) {
          await chrome.tabs.remove(ids);
        }
        send({ type: 'bridge:response', requestId, ok: true, data: { closed: ids.length } });
        return;
      }

      send({ type: 'bridge:response', requestId, ok: false, error: `Comando browser no soportado: ${command}` });
      return;
    } catch (err) {
      send({ type: 'bridge:response', requestId, ok: false, error: err?.message || 'Error cerrando pestañas' });
      return;
    }
  }

  if (target !== 'youtube') {
    send({
      type: 'bridge:response',
      requestId,
      ok: false,
      error: `Target no soportado: ${target}`,
    });
    return;
  }

  try {
    if (command === 'ensure_tab') {
      let tab = await findYouTubeTab();
      let created = false;
      if (!tab) {
        tab = await chrome.tabs.create({ url: 'https://www.youtube.com', active: true });
        created = true;
      }
      await focusTab(tab);
      const stateRes = created ? null : await sendToTab(tab.id, { type: 'yt:get_state' });
      send({
        type: 'bridge:response',
        requestId,
        ok: true,
        data: { created, state: stateRes?.state ?? { tabOpen: true } },
      });
      return;
    }

    if (command === 'play_video') {
      const targetUrl =
        payload?.url ||
        (payload?.videoId ? `https://www.youtube.com/watch?v=${payload.videoId}` : null);
      if (!targetUrl) {
        send({ type: 'bridge:response', requestId, ok: false, error: 'URL de video faltante' });
        return;
      }

      let tab = await findYouTubeTab();
      if (tab) {
        await chrome.tabs.update(tab.id, { url: targetUrl, active: true });
        await focusTab(tab);
      } else {
        tab = await chrome.tabs.create({ url: targetUrl, active: true });
        await focusTab(tab);
      }

      send({
        type: 'bridge:response',
        requestId,
        ok: true,
        data: { message: 'Reproduciendo video' },
      });
      return;
    }

    if (command === 'go_home') {
      let tab = await findYouTubeTab();
      if (tab) {
        await chrome.tabs.update(tab.id, { url: 'https://www.youtube.com', active: true });
        await focusTab(tab);
      } else {
        tab = await chrome.tabs.create({ url: 'https://www.youtube.com', active: true });
        await focusTab(tab);
      }
      send({ type: 'bridge:response', requestId, ok: true, data: { message: 'Inicio de YouTube' } });
      return;
    }

    if (command === 'switch_tab') {
      const targetId = Number(payload?.tabId);
      const tabs = await chrome.tabs.query({ url: YOUTUBE_URL_PATTERN });
      const targetTab = tabs.find((t) => t.id === targetId);
      if (!targetTab) {
        send({ type: 'bridge:response', requestId, ok: false, error: 'Pestaña de YouTube no encontrada' });
        return;
      }
      selectedTabId = targetTab.id;
      await focusTab(targetTab);
      await syncActiveYouTubeTab();
      send({ type: 'bridge:response', requestId, ok: true, data: { message: 'Cambiado a pestaña de YouTube' } });
      return;
    }

    const tab = await findYouTubeTab();
    if (!tab) {
      send({
        type: 'bridge:response',
        requestId,
        ok: false,
        error: 'No hay ninguna pestaña de YouTube abierta',
      });
      return;
    }

    const res = await sendToTab(tab.id, {
      type: 'yt:command',
      command,
      payload: payload || {},
    });

    if (!res) {
      send({
        type: 'bridge:response',
        requestId,
        ok: false,
        error: 'Recarga la pestaña de YouTube para activar el puente',
      });
      return;
    }

    send({
      type: 'bridge:response',
      requestId,
      ok: !!res.ok,
      data: res.data,
      error: res.error,
    });
  } catch (err) {
    send({
      type: 'bridge:response',
      requestId,
      ok: false,
      error: err?.message || 'Error en extensión',
    });
  }
}

// Listen to live state updates from content script (and wake WS if needed)
chrome.runtime.onMessage.addListener((msg, sender) => {
  if (!ws || ws.readyState !== WebSocket.OPEN) {
    connect();
  }
  if (msg?.type === 'yt:state_update' && msg.state) {
    const senderTabId = sender?.tab?.id ?? null;
    if (selectedTabId !== null && senderTabId !== null && senderTabId !== selectedTabId) {
      return;
    }
    listYouTubeTabs().then((allTabs) => {
      send({
        type: 'bridge:event',
        channel: 'youtube',
        event: 'state',
        payload: { ...msg.state, tabOpen: true, tabs: allTabs, activeTabId: senderTabId },
      });
    });
  }
});

// Clicking the extension icon forces immediate reconnect + sync
chrome.action.onClicked.addListener(() => {
  connect();
  syncActiveYouTubeTab();
});

// Keep service worker alive & reconnecting
chrome.alarms.create('artag-keepalive', { periodInMinutes: 1 });
chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === 'artag-keepalive') {
    connect();
  }
});

chrome.runtime.onStartup.addListener(connect);
chrome.runtime.onInstalled.addListener(connect);
setBadge(false);
connect();
