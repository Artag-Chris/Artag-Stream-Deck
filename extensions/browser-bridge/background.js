const BRIDGE_URLS = ['ws://127.0.0.1:3030/ws/bridge', 'ws://localhost:3030/ws/bridge'];
const YOUTUBE_URL_PATTERN = '*://*.youtube.com/*';
const SELECTED_TAB_KEY = 'artag_yt_selected_tab_v1';
const TAB_REFRESH_DEBOUNCE_MS = 180;

let ws = null;
let urlIndex = 0;
let reconnectTimer = null;
let heartbeatTimer = null;
let selectedTabId = null;
let selectionLoaded = false;
let tabsRefreshTimer = null;
const knownYouTubeTabIds = new Set();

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

function getStorageAreas() {
  const areas = [];
  try {
    if (chrome.storage && chrome.storage.session) areas.push(chrome.storage.session);
  } catch {
    // ignore
  }
  try {
    if (chrome.storage && chrome.storage.local) areas.push(chrome.storage.local);
  } catch {
    // ignore
  }
  return areas;
}

function callStorage(area, method, arg) {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(value);
    };
    const timer = setTimeout(() => finish(undefined), 1000);
    if (!area || typeof area[method] !== 'function') {
      finish(undefined);
      return;
    }
    try {
      const maybePromise = area[method](arg, (result) => finish(result));
      if (maybePromise && typeof maybePromise.then === 'function') {
        maybePromise.then((result) => finish(result)).catch(() => finish(undefined));
      }
    } catch {
      finish(undefined);
    }
  });
}

async function loadSelectedTabId() {
  if (selectionLoaded) return;
  selectionLoaded = true;
  for (const area of getStorageAreas()) {
    try {
      const data = await callStorage(area, 'get', SELECTED_TAB_KEY);
      const raw = Number(data?.[SELECTED_TAB_KEY]);
      if (Number.isInteger(raw) && raw > 0) {
        selectedTabId = raw;
        return;
      }
    } catch {
      // try next storage area
    }
  }
}

const selectionReady = loadSelectedTabId();

async function setSelectedTabId(tabId) {
  const normalized = Number.isInteger(tabId) && tabId > 0 ? tabId : null;
  if (selectedTabId === normalized) return;
  selectedTabId = normalized;
  for (const area of getStorageAreas()) {
    try {
      if (normalized === null) {
        await callStorage(area, 'remove', SELECTED_TAB_KEY);
      } else {
        await callStorage(area, 'set', { [SELECTED_TAB_KEY]: normalized });
      }
    } catch {
      // ignore storage failures on one area and try next
    }
  }
}

function isYouTubeUrl(url) {
  return /^https?:\/\/([^/]+\.)?youtube\.com(\/|$)/i.test(url || '');
}

function isYouTubeTab(tab) {
  if (!tab) return false;
  return isYouTubeUrl(tab.url || tab.pendingUrl || '');
}

function cleanYouTubeTitle(title) {
  return (title || 'YouTube').replace(/\s*-\s*YouTube\s*$/i, '').trim() || 'YouTube';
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
      version: '2.0.3',
    });
    void syncActiveYouTubeTab();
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

async function listYouTubeTabs() {
  const tabs = await chrome.tabs.query({ url: YOUTUBE_URL_PATTERN });
  const mapped = tabs
    .filter((t) => t.id !== undefined)
    .map((t) => ({
      tabId: t.id,
      windowId: t.windowId ?? 0,
      title: cleanYouTubeTitle(t.title),
      active: Boolean(t.active),
      audible: Boolean(t.audible),
    }));

  knownYouTubeTabIds.clear();
  for (const tab of mapped) knownYouTubeTabIds.add(tab.tabId);
  return mapped;
}

async function findYouTubeTab() {
  await selectionReady;
  const tabs = (await chrome.tabs.query({ url: YOUTUBE_URL_PATTERN })).filter((t) => t.id !== undefined);
  if (tabs.length === 0) {
    if (selectedTabId !== null) await setSelectedTabId(null);
    return null;
  }

  if (selectedTabId !== null) {
    const chosen = tabs.find((t) => t.id === selectedTabId);
    if (chosen) return chosen;
  }

  const next = tabs.find((t) => t.audible) || tabs.find((t) => t.active) || tabs[0];
  if (next?.id !== undefined) await setSelectedTabId(next.id);
  return next || null;
}

async function focusTab(tab) {
  if (!tab || tab.id === undefined) return;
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

function baseTabState(tab) {
  return {
    tabOpen: true,
    playing: Boolean(tab?.audible),
    title: cleanYouTubeTitle(tab?.title),
    channel: 'YouTube',
    thumbnail: '',
    videoId: null,
    url: tab?.url || null,
    volume: 100,
    muted: false,
    currentTime: 0,
    duration: 0,
    isFullscreen: false,
    isTheater: false,
    captionsEnabled: false,
  };
}

function broadcastYouTubeState(state, tabs, tabId) {
  send({
    type: 'bridge:event',
    channel: 'youtube',
    event: 'state',
    payload: {
      ...state,
      tabOpen: true,
      tabs,
      activeTabId: tabId,
    },
  });
}

async function syncActiveYouTubeTab() {
  await selectionReady;
  const tab = await findYouTubeTab();
  const allTabs = await listYouTubeTabs();

  if (!tab || tab.id === undefined) {
    send({
      type: 'bridge:event',
      channel: 'youtube',
      event: 'state',
      payload: { tabOpen: false, tabs: [], activeTabId: null },
    });
    return;
  }

  const res = await sendToTab(tab.id, { type: 'yt:get_state' });
  const state = res?.state || baseTabState(tab);
  broadcastYouTubeState(state, allTabs, tab.id);
}

function scheduleTabsRefresh() {
  clearTimeout(tabsRefreshTimer);
  tabsRefreshTimer = setTimeout(async () => {
    tabsRefreshTimer = null;
    if (!ws || ws.readyState !== WebSocket.OPEN) return;
    try {
      await syncActiveYouTubeTab();
    } catch {
      // ignore transient tab query errors
    }
  }, TAB_REFRESH_DEBOUNCE_MS);
}

async function handleYouTubeStateUpdate(senderTabId, state) {
  await selectionReady;

  if (selectedTabId === null) {
    const tab = await findYouTubeTab();
    if (!tab || tab.id !== senderTabId) {
      if (tab) await syncActiveYouTubeTab();
      return;
    }
  }

  if (selectedTabId !== senderTabId) return;

  const allTabs = await listYouTubeTabs();
  broadcastYouTubeState(state, allTabs, senderTabId);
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
    await selectionReady;

    if (command === 'refresh_tabs') {
      await syncActiveYouTubeTab();
      const tabs = await listYouTubeTabs();
      send({
        type: 'bridge:response',
        requestId,
        ok: true,
        data: { tabs, activeTabId: selectedTabId },
      });
      return;
    }

    if (command === 'ensure_tab') {
      let tab = await findYouTubeTab();
      let created = false;
      if (!tab) {
        tab = await chrome.tabs.create({ url: 'https://www.youtube.com', active: true });
        created = true;
        if (tab.id !== undefined) await setSelectedTabId(tab.id);
      }
      await focusTab(tab);
      const stateRes = !created && tab?.id !== undefined ? await sendToTab(tab.id, { type: 'yt:get_state' }) : null;
      const allTabs = await listYouTubeTabs();
      const state = stateRes?.state || baseTabState(tab);
      const activeTabId = tab?.id ?? null;
      broadcastYouTubeState(state, allTabs, activeTabId);
      send({
        type: 'bridge:response',
        requestId,
        ok: true,
        data: { created, state, tabs: allTabs, activeTabId },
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
      if (tab?.id !== undefined) {
        await chrome.tabs.update(tab.id, { url: targetUrl, active: true });
        await focusTab(tab);
      } else {
        tab = await chrome.tabs.create({ url: targetUrl, active: true });
        if (tab?.id !== undefined) await setSelectedTabId(tab.id);
        await focusTab(tab);
      }

      scheduleTabsRefresh();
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
      if (tab?.id !== undefined) {
        await chrome.tabs.update(tab.id, { url: 'https://www.youtube.com', active: true });
        await focusTab(tab);
      } else {
        tab = await chrome.tabs.create({ url: 'https://www.youtube.com', active: true });
        if (tab?.id !== undefined) await setSelectedTabId(tab.id);
        await focusTab(tab);
      }
      scheduleTabsRefresh();
      send({ type: 'bridge:response', requestId, ok: true, data: { message: 'Inicio de YouTube' } });
      return;
    }

    if (command === 'close_tab') {
      const tabs = await chrome.tabs.query({ url: YOUTUBE_URL_PATTERN });
      const requestedId = Number(payload?.tabId);
      let targetTab =
        Number.isFinite(requestedId) && requestedId > 0
          ? tabs.find((t) => t.id === requestedId)
          : await findYouTubeTab();
      if (!targetTab || targetTab.id === undefined) {
        send({ type: 'bridge:response', requestId, ok: false, error: 'Pestaña de YouTube no encontrada' });
        return;
      }

      const closedId = targetTab.id;
      await chrome.tabs.remove(closedId);
      knownYouTubeTabIds.delete(closedId);
      if (selectedTabId === closedId) {
        await setSelectedTabId(null);
      }
      await syncActiveYouTubeTab();
      const remainingTabs = await listYouTubeTabs();
      const nextActive = await findYouTubeTab();
      const nextStateRes =
        nextActive?.id !== undefined ? await sendToTab(nextActive.id, { type: 'yt:get_state' }) : null;
      const nextState =
        nextActive && nextActive.id !== undefined ? nextStateRes?.state || baseTabState(nextActive) : null;
      send({
        type: 'bridge:response',
        requestId,
        ok: true,
        data: {
          message: 'Pestaña de YouTube cerrada',
          closedTabId: closedId,
          tabs: remainingTabs,
          activeTabId: nextActive?.id ?? null,
          state: nextState,
        },
      });
      return;
    }

    if (command === 'switch_tab') {
      const targetId = Number(payload?.tabId);
      const tabs = await chrome.tabs.query({ url: YOUTUBE_URL_PATTERN });
      const targetTab = tabs.find((t) => t.id === targetId);
      if (!targetTab || targetTab.id === undefined) {
        send({ type: 'bridge:response', requestId, ok: false, error: 'Pestaña de YouTube no encontrada' });
        return;
      }

      await setSelectedTabId(targetTab.id);
      await focusTab(targetTab);
      const stateRes = await sendToTab(targetTab.id, { type: 'yt:get_state' });
      const allTabs = await listYouTubeTabs();
      const state = stateRes?.state || baseTabState(targetTab);
      broadcastYouTubeState(state, allTabs, targetTab.id);
      send({
        type: 'bridge:response',
        requestId,
        ok: true,
        data: {
          message: 'Cambiado a pestaña de YouTube',
          state,
          tabs: allTabs,
          activeTabId: targetTab.id,
        },
      });
      return;
    }

    const tab = await findYouTubeTab();
    if (!tab || tab.id === undefined) {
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

// Listen to live state updates from content scripts (and wake WS if needed)
chrome.runtime.onMessage.addListener((msg, sender) => {
  if (!ws || ws.readyState !== WebSocket.OPEN) {
    connect();
  }
  if (msg?.type === 'yt:state_update' && msg.state) {
    const senderTabId = sender?.tab?.id;
    if (typeof senderTabId === 'number') {
      void handleYouTubeStateUpdate(senderTabId, msg.state);
    }
  }
});

// Keep tab list and selected tab state in sync when browser tabs change
chrome.tabs.onRemoved.addListener((tabId) => {
  knownYouTubeTabIds.delete(tabId);
  scheduleTabsRefresh();
});

chrome.tabs.onCreated.addListener((tab) => {
  if (isYouTubeTab(tab)) scheduleTabsRefresh();
});

chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
  const wasKnown = knownYouTubeTabIds.has(tabId);
  const isKnownNow = isYouTubeTab(tab);
  if (!wasKnown && !isKnownNow) return;
  if (changeInfo.url || changeInfo.title !== undefined || changeInfo.status === 'complete') {
    scheduleTabsRefresh();
  }
});

chrome.tabs.onActivated.addListener(() => {
  scheduleTabsRefresh();
});

// Clicking the extension icon forces immediate reconnect + sync
chrome.action.onClicked.addListener(() => {
  connect();
  void syncActiveYouTubeTab();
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
