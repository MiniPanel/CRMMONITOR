// ── CRM Chat Monitor – popup script ───────────────────────────────────────────
const CRM_URL = 'https://hpcdax.crm.dynamics.com/main.aspx?forceUCI=1&appid=02f7c914-5a2c-eb11-a813-000d3af68ad4';
const pulseDot       = document.getElementById('pulseDot');
const headerStatus   = document.getElementById('headerStatus');
const btnStart       = document.getElementById('btnStart');
const btnStop        = document.getElementById('btnStop');
const btnOpenCRM     = document.getElementById('btnOpenCRM');
const btnRefresh     = document.getElementById('btnRefresh');
const btnMute        = document.getElementById('btnMute');
const btnCopy        = document.getElementById('btnCopy');
const btnClear       = document.getElementById('btnClear');
const chatList       = document.getElementById('chatList');
const statTotal      = document.getElementById('statTotal');
const statToday      = document.getElementById('statToday');
const statSeen       = document.getElementById('statSeen');
const statQueue      = document.getElementById('statQueue');
const statLive       = document.getElementById('statLive');
const footerLastSeen = document.getElementById('footerLastSeen');

// ── Queue classification ───────────────────────────────────────────────────────
function classifyQueue(queue) {
  if (!queue) return 'other';
  const q = queue.toUpperCase();
  if (q.includes('EN-IN'))              return 'wain';
  if (q.includes('POLYPERSONALDEVICES')) return 'poly';
  if (q.includes('CONPC') || q.includes('COMPC') || q.includes('DEFAULT') || q.includes('COMPUTING')) return 'wapc';
  if (q.includes('CONPR') || q.includes('COMPR'))          return 'waprint';
  return 'other';
}

const TAB_LABELS = { poly: 'POLY', wapc: 'WA PC', waprint: 'WA Print', wain: 'WA IN', other: 'Other' };

// ── Active tab state ──────────────────────────────────────────────────────────
let activeTab = 'all';
document.querySelectorAll('.tab-btn').forEach(btn => {
  btn.addEventListener('click', () => {
    activeTab = btn.dataset.tab;
    document.querySelectorAll('.tab-btn').forEach(b => b.classList.remove('active'));
    btn.classList.add('active');
    renderChats(cachedHistory);
  });
});

// ── Helpers ───────────────────────────────────────────────────────────────────
function timeAgo(ts) {
  if (!ts) return '–';
  const diff = Date.now() - ts;
  const s = Math.floor(diff / 1000);
  if (s < 60)  return `${s}s ago`;
  const m = Math.floor(s / 60);
  if (m < 60)  return `${m}m ago`;
  const h = Math.floor(m / 60);
  return `${h}h ago`;
}

function isToday(ts) {
  const d = new Date(ts), n = new Date();
  return d.getDate() === n.getDate() && d.getMonth() === n.getMonth() && d.getFullYear() === n.getFullYear();
}

function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }

function escHtml(str) {
  return String(str).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
}

// ── Refresh button ────────────────────────────────────────────────────────────
btnRefresh.addEventListener('click', () => {
  btnRefresh.style.transform = 'rotate(360deg)';
  btnRefresh.style.transition = 'transform 0.4s ease';
  setTimeout(() => { btnRefresh.style.transform = ''; btnRefresh.style.transition = ''; }, 400);
  refresh();
});

// ── Mute state ────────────────────────────────────────────────────────────────
let isMuted = false;
function loadMuteState() {
  chrome.storage.local.get(['soundMuted'], r => {
    isMuted = !!r.soundMuted;
    updateMuteBtn();
  });
}

function updateMuteBtn() {
  if (isMuted) {
    btnMute.textContent = '🔇';
    btnMute.classList.add('muted-state');
    btnMute.title = 'Sound muted — click to unmute';
  } else {
    btnMute.textContent = '🔔';
    btnMute.classList.remove('muted-state');
    btnMute.title = 'Sound on — click to mute';
  }
}

btnMute.addEventListener('click', () => {
  isMuted = !isMuted;
  chrome.storage.local.set({ soundMuted: isMuted });
  updateMuteBtn();
});

// ── Copy active chats ─────────────────────────────────────────────────────────
let cachedHistory = [];
btnCopy.addEventListener('click', () => {
  const visible = getVisibleChats(cachedHistory).filter(c => c.active !== false);
  if (!visible.length) {
    btnCopy.textContent = '✗ None';
    setTimeout(() => { btnCopy.innerHTML = '⎘ Copy'; }, 1500);
    return;
  }
  const lines = visible.map((c, i) => {
    const q = c.queue ? `[${c.queue}]` : '';
    return `${i + 1}. ${c.subject || 'New Chat'}${q}`;
  });
  navigator.clipboard.writeText(lines.join('\n')).then(() => {
    btnCopy.classList.add('copied');
    btnCopy.innerHTML = '✓ Copied';
    setTimeout(() => { btnCopy.classList.remove('copied'); btnCopy.innerHTML = '⎘ Copy'; }, 1800);
  }).catch(() => {
    btnCopy.textContent = '✗ Error';
    setTimeout(() => { btnCopy.innerHTML = '⎘ Copy'; }, 1500);
  });
});

// ── Filter and SORT chats by active tab ───────────────────────────────────────
function getVisibleChats(history) {
  let filtered = history;
  if (activeTab !== 'all') {
    filtered = history.filter(c => classifyQueue(c.queue) === activeTab);
  }
  
  // SORT: active chats first, inactive (picked) chats last.
  return [...filtered].sort((a, b) => {
    const aActive = a.active !== false;
    const bActive = b.active !== false;
    if (aActive === bActive) return 0; 
    return aActive ? -1 : 1;           
  });
}

// ── Update tab counts ─────────────────────────────────────────────────────────
function updateTabCounts(history) {
  const active = history.filter(c => c.active !== false);
  document.getElementById('cnt-all').textContent    = active.length;
  document.getElementById('cnt-poly').textContent   = active.filter(c => classifyQueue(c.queue) === 'poly').length;
  document.getElementById('cnt-wapc').textContent   = active.filter(c => classifyQueue(c.queue) === 'wapc').length;
  document.getElementById('cnt-waprint').textContent = active.filter(c => classifyQueue(c.queue) === 'waprint').length;
  document.getElementById('cnt-wain').textContent   = active.filter(c => classifyQueue(c.queue) === 'wain').length;
}

// ── Render chat list ──────────────────────────────────────────────────────────
function renderChats(history) {
  cachedHistory = history;
  const today = history.filter(c => isToday(c.notifiedAt));
  const activeChats = history.filter(c => c.active !== false);
  
  statTotal.textContent = history.length;
  statToday.textContent = today.length;
  statQueue.textContent = activeChats.length;
  updateTabCounts(history);

  const visible = getVisibleChats(history).slice(0, 30);

  if (!visible.length) {
    chatList.innerHTML = `<div class="empty">${activeTab === 'all' ? 'No chats detected yet' : 'No chats in this queue'}</div>`;
    return;
  }

  chatList.innerHTML = visible.map(c => {
    const isActive = c.active !== false;
    const tabKey   = classifyQueue(c.queue);
    const q        = c.queue ? `· ${c.queue}` : '';
    const t        = timeAgo(c.notifiedAt);
    
    if (!isActive) {
      return `
        <div class="chat-item removed" data-tab="${tabKey}">
          <span class="dot old"></span>
          <div class="chat-body">
            <div class="chat-subject removed-text">${escHtml(c.subject || 'Chat')}</div>
            <div class="chat-meta">Closed · ${t}${q}</div>
          </div>
          <span class="badge-closed">Closed</span>
        </div>`;
    }

    const fresh = (Date.now() - c.notifiedAt) < 5 * 60 * 1000;
    const tabBadgeClass = `badge-${tabKey}`;
    const tabLabel = TAB_LABELS[tabKey] || tabKey;

    return `
      <div class="chat-item" data-tab="${tabKey}">
        <span class="dot ${fresh ? '' : 'fading'}"></span>
        <div class="chat-body">
          <div class="chat-subject">${escHtml(c.subject || 'New Chat')}</div>
          <div class="chat-meta">${t}${q}</div>
        </div>
        <span class="${tabBadgeClass}">${tabLabel}</span>
      </div>`;
  }).join('');
}

// ── Status UI ─────────────────────────────────────────────────────────────────
function setStatus(active, label) {
  if (active) {
    pulseDot.classList.add('active');
    headerStatus.textContent = label;
    btnStart.disabled = true;
    btnStop.disabled  = false;
    btnStart.classList.remove('primary');
  } else {
    pulseDot.classList.remove('active');
    headerStatus.textContent = label || 'Idle';
    btnStart.disabled = false;
    btnStop.disabled  = true;
    btnStart.classList.add('primary');
  }
}

// ── Send message with retries ─────────────────────────────────────────────────
function sendToTab(tabId, message, maxAttempts = 8, delayMs = 1500) {
  return new Promise((resolve) => {
    let attempts = 0;
    function attempt() {
      attempts++;
      chrome.tabs.sendMessage(tabId, message, (resp) => {
        if (chrome.runtime.lastError || !resp) {
          if (attempts < maxAttempts) setTimeout(attempt, delayMs);
          else resolve(null);
        } else {
          resolve(resp);
        }
      });
    }
    attempt();
  });
}

// ── Refresh popup ─────────────────────────────────────────────────────────────
function refresh() {
  chrome.runtime.sendMessage({ type: 'GET_STATUS' }, result => {
    if (chrome.runtime.lastError) return;
    const history  = result?.chatHistory || [];
    const lastSeen = result?.lastSeen;
    renderChats(history);
    footerLastSeen.textContent = lastSeen ? `Last update: ${timeAgo(lastSeen)}` : 'Last update: –';
  });

  chrome.tabs.query({ url: 'https://hpcdax.crm.dynamics.com/*' }, tabs => {
    if (!tabs.length) {
      setStatus(false, 'CRM tab not open');
      statSeen.textContent = '–';
      statLive.textContent = '–';
      return;
    }
    const primaryTab = tabs[0];
    chrome.tabs.sendMessage(primaryTab.id, { type: 'GET_CONTENT_STATUS' }, resp => {
      if (!chrome.runtime.lastError && resp) {
        setStatus(resp.monitoring, resp.monitoring ? 'Monitoring (1 tab)' : 'Idle');
        statSeen.textContent = resp.seenCount || 0;
        statLive.textContent = resp.liveCount || '–';
      } else {
        setStatus(false, 'Idle');
        statSeen.textContent = '–';
        statLive.textContent = '–';
      }
    });
  });
}

// ── Start button ──────────────────────────────────────────────────────────────
btnStart.addEventListener('click', async () => {
  btnStart.disabled = true;
  btnStart.textContent = '…';
  setStatus(false, 'Starting…');
  
  const tabs = await new Promise(res => chrome.tabs.query({ url: 'https://hpcdax.crm.dynamics.com/*' }, res));

  if (!tabs.length) {
    setStatus(false, 'Opening CRM…');
    const tab = await new Promise(res => chrome.tabs.create({ url: CRM_URL }, res));
    await new Promise(res => {
      function listener(id, info) {
        if (id === tab.id && info.status === 'complete') { chrome.tabs.onUpdated.removeListener(listener); res(); }
      }
      chrome.tabs.onUpdated.addListener(listener);
      setTimeout(res, 20000);
    });
    await sleep(3000);
    const resp = await sendToTab(tab.id, { type: 'INITIALIZE_AND_MONITOR' });
    if (resp?.ok) setStatus(true, 'Monitoring (1 tab)');
    else {
      try {
        await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ['content.js'] });
        await sleep(2000);
        await sendToTab(tab.id, { type: 'INITIALIZE_AND_MONITOR' }, 4, 1000);
        setStatus(true, 'Monitoring (1 tab)');
      } catch(e) { setStatus(false, 'Failed — reload CRM tab'); }
    }
  } else {
    const primaryTab = tabs[0];
    let started = 0;
    for (const tab of tabs.slice(1)) {
      chrome.tabs.sendMessage(tab.id, { type: 'STOP_MONITORING' }, () => {});
    }
    const resp = await sendToTab(primaryTab.id, { type: 'INITIALIZE_AND_MONITOR' }, 5, 1000);
    if (resp?.ok) started = 1;
    else {
      try {
        await chrome.scripting.executeScript({ target: { tabId: primaryTab.id }, files: ['content.js'] });
        await sleep(1500);
        const r2 = await sendToTab(primaryTab.id, { type: 'INITIALIZE_AND_MONITOR' }, 3, 800);
        if (r2?.ok) started = 1;
      } catch(e) {}
    }
    setStatus(started > 0, started > 0 ? 'Monitoring (1 tab)' : 'Failed — reload CRM tab');
  }
  btnStart.textContent = '▶ Start';
  setTimeout(refresh, 600);
});

// ── Stop button ───────────────────────────────────────────────────────────────
btnStop.addEventListener('click', () => {
  chrome.tabs.query({ url: 'https://hpcdax.crm.dynamics.com/*' }, tabs => {
    if (tabs.length) chrome.tabs.sendMessage(tabs[0].id, { type: 'STOP_MONITORING' }, () => {});
  });
  chrome.runtime.sendMessage({ type: 'CLEAR_BADGE' });
  setTimeout(refresh, 500);
});

// ── Open CRM (ALWAYS opens a new tab and sets it up) ──────────────────────────
btnOpenCRM.addEventListener('click', async () => {
  btnOpenCRM.textContent = '…';
  
  // 1. Always create a brand new tab
  const newTab = await new Promise(res => chrome.tabs.create({ url: CRM_URL }, res));
  
  // 2. Stop monitoring on ALL other existing CRM tabs
  const allTabs = await new Promise(res => chrome.tabs.query({ url: 'https://hpcdax.crm.dynamics.com/*' }, res));
  for (const tab of allTabs) {
    if (tab.id !== newTab.id) {
      chrome.tabs.sendMessage(tab.id, { type: 'STOP_MONITORING' }, () => {});
    }
  }

  // 3. Wait for the new tab to finish loading
  await new Promise(res => {
    function listener(id, info) {
      if (id === newTab.id && info.status === 'complete') {
        chrome.tabs.onUpdated.removeListener(listener);
        res();
      }
    }
    chrome.tabs.onUpdated.addListener(listener);
    setTimeout(res, 15000); 
  });
  
  await sleep(3000); 

  // 4. Inject content script and trigger automated setup + monitoring
  try {
    await chrome.scripting.executeScript({ target: { tabId: newTab.id }, files: ['content.js'] });
  } catch(e) { /* Already injected or ignored */ }
  
  await sleep(2000);

  const resp = await sendToTab(newTab.id, { type: 'INITIALIZE_AND_MONITOR' }, 5, 1500);
  if (resp?.ok) {
    setStatus(true, 'Monitoring (New Tab)');
  } else {
    setStatus(false, 'Setup failed — check console');
  }
  
  btnOpenCRM.textContent = '↗ Open Dynamics 365 CRM';
  setTimeout(refresh, 1000);
});

// ── Clear history AND seen GUIDs ──────────────────────────────────────────────
btnClear.addEventListener('click', () => {
  chrome.storage.local.set({ chatHistory: [], seenGuids: [], lastSeen: null }, () => {
    refresh();
    // Also tell content script to clear its memory
    chrome.tabs.query({ url: 'https://hpcdax.crm.dynamics.com/*' }, tabs => {
      if (tabs.length) {
        chrome.tabs.sendMessage(tabs[0].id, { type: 'CLEAR_SEEN_GUIDS' }, () => {});
      }
    });
  });
  chrome.runtime.sendMessage({ type: 'CLEAR_BADGE' });
});

// ── Init ──────────────────────────────────────────────────────────────────────
loadMuteState();
refresh();
setInterval(refresh, 5000);