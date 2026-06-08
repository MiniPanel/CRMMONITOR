// ── CRM Chat Monitor – background service worker ──────────────────────────────

const ALARM_NAME = 'crm-keepalive';

chrome.alarms.create(ALARM_NAME, { periodInMinutes: 0.4 });
chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === ALARM_NAME) { /* keepalive ping */ }
});

// ── Ting sound via Web Audio API ──────────────────────────────────────────────
// Service workers can't use AudioContext directly, so we inject a tiny script
// into an existing CRM tab to play the sound there.
function playTingInTab(tabId) {
  chrome.scripting.executeScript({
    target: { tabId },
    func: () => {
      try {
        const ctx  = new (window.AudioContext || window.webkitAudioContext)();
        // Bell-like ting: short sine burst at ~880 Hz with fast decay
        const osc  = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.type      = 'sine';
        osc.frequency.setValueAtTime(880, ctx.currentTime);
        osc.frequency.exponentialRampToValueAtTime(660, ctx.currentTime + 0.3);
        gain.gain.setValueAtTime(0.55, ctx.currentTime);
        gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.6);
        osc.start(ctx.currentTime);
        osc.stop(ctx.currentTime + 0.65);
        osc.onended = () => ctx.close();
      } catch (e) { /* ignore if AudioContext blocked */ }
    }
  }).catch(() => {}); // ignore if tab is gone / no permission
}

function maybePingSound(count) {
  // Check mute flag first, then find a CRM tab to play in
  chrome.storage.local.get(['soundMuted'], r => {
    if (r.soundMuted) return;
    chrome.tabs.query({ url: 'https://hpcdax.crm.dynamics.com/*' }, tabs => {
      if (!tabs.length) return;
      // Play once per new chat, up to 3 tings (staggered 350ms apart)
      const pings = Math.min(count, 3);
      for (let i = 0; i < pings; i++) {
        setTimeout(() => playTingInTab(tabs[0].id), i * 350);
      }
    });
  });
}

// ── Message handler ────────────────────────────────────────────────────────────
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {

  // ── New chats detected ───────────────────────────────────────────────────
  if (message.type === 'NEW_CHATS') {
    const chats = message.chats;
    const now   = Date.now();

    chrome.storage.local.get(['chatHistory'], (result) => {
      let history = result.chatHistory || [];

      const existingGuids = new Set(history.map(c => c.guid));
      const truly_new = chats.filter(c => !existingGuids.has(c.guid));

      if (!truly_new.length) {
        sendResponse({ ok: true, added: 0 });
        return;
      }

      truly_new.forEach(c => history.unshift({ ...c, notifiedAt: now, active: true }));
      history = history.slice(0, 100);

      chrome.storage.local.set({ chatHistory: history, lastSeen: now });

      const activeCount = history.filter(c => c.active).length;
      chrome.action.setBadgeText({ text: String(activeCount) });
      chrome.action.setBadgeBackgroundColor({ color: '#E53E3E' });

      // Play ting sound for new chats
      maybePingSound(truly_new.length);

      // Desktop notification
      const title = truly_new.length === 1
        ? '🟢 New Chat Assigned'
        : `🟢 ${truly_new.length} New Chats`;
      const body = truly_new.map(c => c.subject || 'Untitled').join('\n');
      chrome.notifications.create(`crm-${Date.now()}`, {
        type: 'basic', iconUrl: 'icon48.png', title, message: body, priority: 2
      });

      sendResponse({ ok: true, added: truly_new.length });
    });

    return true; // async
  }

  // ── Chats removed from Open Items ────────────────────────────────────────
  if (message.type === 'CHATS_REMOVED') {
    const removedGuids = new Set(message.guids);

    chrome.storage.local.get(['chatHistory'], (result) => {
      let history = result.chatHistory || [];

      let changed = false;
      history = history.map(c => {
        if (removedGuids.has(c.guid) && c.active) {
          changed = true;
          return { ...c, active: false, removedAt: Date.now() };
        }
        return c;
      });

      if (changed) {
        chrome.storage.local.set({ chatHistory: history });

        const activeCount = history.filter(c => c.active).length;
        if (activeCount === 0) {
          chrome.action.setBadgeText({ text: '' });
        } else {
          chrome.action.setBadgeText({ text: String(activeCount) });
        }
      }

      sendResponse({ ok: true });
    });

    return true; // async
  }

  // ── Clear badge ───────────────────────────────────────────────────────────
  if (message.type === 'CLEAR_BADGE') {
    chrome.action.setBadgeText({ text: '' });
    sendResponse({ ok: true });
  }

  // ── Get status ────────────────────────────────────────────────────────────
  if (message.type === 'GET_STATUS') {
    chrome.storage.local.get(['chatHistory', 'lastSeen', 'monitorActive'], (result) => {
      sendResponse(result);
    });
    return true; // async
  }

  // ── Set monitor active ────────────────────────────────────────────────────
  if (message.type === 'SET_MONITOR_ACTIVE') {
    chrome.storage.local.set({ monitorActive: message.value });
    sendResponse({ ok: true });
  }
});

// Clear badge when popup opens
chrome.action.onClicked.addListener(() => {
  chrome.action.setBadgeText({ text: '' });
});