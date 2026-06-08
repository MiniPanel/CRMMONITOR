// CRM Chat Monitor V4 - content script
(function () {
'use strict';
if (window.__crmMonitorV4) return;
window.__crmMonitorV4 = true;

const POLL_MS         = 8000;
const FRESH_DIFF_MINS = 5; 
let monitoring  = false;
let loopTimer   = null;
let seenGuids   = new Set();
let activeGuids = new Set();

const sleep = ms => new Promise(r => setTimeout(r, ms));
const log   = (...a) => console.log('[CRM-Monitor-V4]', ...a);

// ── DASHBOARD AUTOMATION LOGIC ──
async function runAutomation() {
    log("🚀 Dynamics automation started");

    // STEP 1 - Click the dashboard tab
    const dashboardTab = document.querySelector('#tab-id-0') || document.querySelector('[role="tab"]');
    if (dashboardTab) {
        dashboardTab.click();
        log("✓ Dashboard tab clicked");
    }
    await sleep(3000);

    // STEP 2 - Open Dashboard Selector
    const dashboardSelector = document.querySelector('[title="Dashboard Selector"]');
    if (dashboardSelector) {
        dashboardSelector.click();
        log("✓ Dashboard Selector opened");
    }
    await sleep(2000);

    // STEP 3 - Select "Omnichannel Representative Dashboard" (WITH 10-SEC POLLING)
    let omniDashboard = null;
    for (let i = 0; i < 10; i++) {
        omniDashboard = [...document.querySelectorAll('*')].find(el => 
            el.textContent?.trim() === 'Omnichannel Representative Dashboard'
        );
        if (omniDashboard) break;
        await sleep(1000);
    }

    if (omniDashboard) {
        omniDashboard.click();
        log("✓ Omnichannel Representative Dashboard selected");
    } else {
        log("✗ Dashboard option never appeared");
    }
    await sleep(4000); // Wait for new dashboard to fully load

    // STEP 4 - Select "Created On" sorting
    const sortDropdown = document.querySelector('[data-id="OpenItems_OCStreamControl-sortCombobox"]');
    if (sortDropdown) {
        const createdOn = [...sortDropdown.options].find(option => option.text.trim() === 'Created On');
        if (createdOn) {
            sortDropdown.value = createdOn.value;
            sortDropdown.dispatchEvent(new Event('change', { bubbles: true }));
            log("✓ Created On selected");
        } else {
            log("✗ Created On option not found in dropdown");
        }
    } else {
        log("✗ Sort dropdown not found");
    }

    log("✅ Automation completed");
}

// 1. Find the Open Items panel
function getOpenPanel() {
  const byAria = document.querySelector('ul[aria-label="Open work items"]');
  if (byAria) return byAria;
  return document.querySelector('[data-id*="OpenItems_OCStreamControl"][data-id*="GridList"]');
}

// 2. Parse Dynamics date
function parseDate(str) {
  if (!str) return null;
  const d = new Date(str.trim());
  return isNaN(d.getTime()) ? null : d;
}

// 3. Click Refresh
function clickRefresh() {
  for (const el of document.querySelectorAll('button, [role="button"], span, a')) {
    const txt = el.textContent.trim();
    if ((txt === 'Refresh All' || txt === 'Refresh') && el.offsetParent !== null) {
      const btn = el.closest('button, [role="button"]') || el;
      btn.click();
      log('🔄 Refresh clicked:', txt);
      return true;
    }
  }
  const byTitle = document.querySelector('button[title*="Refresh" i]:not([disabled]), [role="button"][title*="Refresh" i]');
  if (byTitle && byTitle.offsetParent !== null) {
    byTitle.click();
    log('🔄 Refresh clicked via title');
    return true;
  }
  const byAria = document.querySelector('[aria-label*="Refresh" i]:not([disabled])');
  if (byAria && byAria.offsetParent !== null) {
    byAria.click();
    log('🔄 Refresh clicked via aria-label');
    return true;
  }
  log('⚠️ No refresh button found');
  return false;
}

// 4. Expand full list
async function expandAllItems() {
  const MAX_CLICKS = 20;
  let clicks = 0;
  while (clicks < MAX_CLICKS) {
    const btn = document.querySelector('[data-id="OpenItems_OCStreamControl-loadMoreButton"]');
    if (!btn) {
      log('View more gone after ' + clicks + ' click(s) - all items loaded');
      break;
    }
    btn.click();
    clicks++;
    log('View more clicked (' + clicks + ')');
    await sleep(1200);
  }
  if (clicks === MAX_CLICKS) log('Reached MAX_CLICKS cap - scanning what is loaded');
}

// 5. Scan Open Items (WITH DETAILED DEBUG LOGGING)
function scanOpenItems() {
  const panel = getOpenPanel();
  if (!panel) return { newChats: [], currentGuids: new Set() };
  
  const items = panel.querySelectorAll('[data-id*="OCStreamControl-ListItem_"]');
  const totalCount = items.length;
  log('🔍 Scanning ' + totalCount + ' open item(s)');

  const currentGuids = new Set();
  const newChats = [];
  
  // Helper to check if a date is strictly TODAY
  const isToday = (date) => {
    if (!date) return false;
    const today = new Date();
    return date.getDate() === today.getDate() &&
           date.getMonth() === today.getMonth() &&
           date.getFullYear() === today.getFullYear();
  };

  items.forEach(li => {
    const m = li.getAttribute('data-id')?.match(/ListItem_([a-f0-9\-]+)$/i);
    if (!m) return;
    const guid = m[1];
    currentGuids.add(guid);

    // 1. Already seen? Skip entirely.
    if (seenGuids.has(guid)) {
      // log('  -> Skipped (already seen):', guid); // Uncomment if you want to see every skip
      return;
    }

    const subjectEl  = li.querySelector('[data-id*="FieldValue_subject' + guid + '"] a');
    const queueEl    = li.querySelector('[data-id*="FieldValue_msdyn_cdsqueueid' + guid + '"] a');
    const modifiedEl = li.querySelector('[data-id*="FieldValue_msdyn_modifiedon' + guid + '"] span');
    const createdEl  = li.querySelector('[data-id*="FieldValue_msdyn_createdon' + guid + '"] span');

    const createdOn  = parseDate(createdEl?.textContent);
    const modifiedOn = parseDate(modifiedEl?.textContent);
    const subject = subjectEl?.textContent?.trim() || 'Unknown Subject';

    // 2. No dates found? Neglect forever.
    if (!createdOn && !modifiedOn) {
      log('  -> ❌ Neglected (No dates found):', subject);
      seenGuids.add(guid);
      return;
    }

    // 3. TODAY'S DATE ONLY FILTER
    if (!isToday(createdOn)) {
      log('  -> ❌ Neglected (Not today, created:', createdEl?.textContent, '):', subject);
      seenGuids.add(guid);
      return;
    }

    // Mark as seen immediately. We evaluate it this one time.
    seenGuids.add(guid);

    // 4. INITIAL GATEKEEPER: Must be <= 5 minutes difference
    let isFresh = false;
    if (createdOn && modifiedOn) {
      const diffMins = Math.abs(createdOn.getTime() - modifiedOn.getTime()) / 60000;
      isFresh = diffMins <= FRESH_DIFF_MINS;
      log('  -> ⏱️ Evaluated (Diff: ' + diffMins.toFixed(1) + 'm):', subject, isFresh ? '✅ VALID NEW' : '❌ NEGLECTED (>5m)');
    } else {
      isFresh = true;
      log('  -> ⏱️ Evaluated (Missing date, treating as fresh):', subject);
    }

    if (isFresh) {
      newChats.push({
        guid,
        subject,
        queue: queueEl?.textContent?.trim() || '',
        createdOn: createdEl?.textContent?.trim() || '',
        modifiedOn: modifiedEl?.textContent?.trim() || '',
      });
      log('  -> 🎉 ADDED AS NEW CHAT:', subject);
    }
  });

  return { newChats, currentGuids, totalCount };
}

// 6. Detect removals
function detectRemovals(currentGuids) {
  const removed = [];
  for (const guid of activeGuids) {
    if (!currentGuids.has(guid)) {
      removed.push(guid);
      log('🗑️ Removed from Open Items (Picked):', guid);
    }
  }
  return removed;
}

// 7. Automated Dashboard Setup
async function setupDashboardAndMonitor() {
    if (monitoring) {
        stopLoop();
        monitoring = false;
        log("⏸️ Paused monitoring for dashboard setup");
    }

    log("⏳ Waiting 5 seconds for page to settle...");
    await sleep(5000);

    await runAutomation();

    await sleep(2000);

    log("▶️ Starting background monitoring...");
    startMonitoring();
}

// 8. One poll cycle
async function pollOnce() {
  if (!monitoring) return;

  // ── CONDITIONAL REFRESH: Only refresh if "Open work items" is actually on the page ──
  const panel = getOpenPanel();
  if (!panel) {
    log('⏸️ Open work items panel not found. Skipping refresh and scan.');
    return; 
  }

  clickRefresh();
  await sleep(3000);
  if (!monitoring) return;

  await expandAllItems();
  if (!monitoring) return;

  const { newChats, currentGuids, totalCount } = scanOpenItems();
  const removed = detectRemovals(currentGuids);
  activeGuids = currentGuids;

  chrome.storage.local.set({ liveCount: totalCount });

  if (newChats.length > 0) {
    chrome.runtime.sendMessage({ type: 'NEW_CHATS', chats: newChats }, () => {
      if (chrome.runtime.lastError) log('Send error:', chrome.runtime.lastError.message);
    });
  }

  if (removed.length > 0) {
    chrome.runtime.sendMessage({ type: 'CHATS_REMOVED', guids: removed }, () => {
      if (chrome.runtime.lastError) log('Remove send error:', chrome.runtime.lastError.message);
    });
  }
}

// 9. Start / stop
function startLoop() {
  if (loopTimer) return;
  loopTimer = setInterval(pollOnce, POLL_MS);
  log('🔄 Loop started every ' + (POLL_MS / 1000) + 's');
  pollOnce();
}

function stopLoop() {
  if (loopTimer) { clearInterval(loopTimer); loopTimer = null; }
}

function loadSeenGuids() {
  return new Promise(res => {
    chrome.storage.local.get(['seenGuids'], r => {
      (r.seenGuids || []).forEach(g => seenGuids.add(g));
      log('💾 Loaded ' + seenGuids.size + ' seen GUIDs from storage');
      res();
    });
  });
}

async function startMonitoring() {
  if (monitoring) return;
  monitoring = true;
  chrome.runtime.sendMessage({ type: 'SET_MONITOR_ACTIVE', value: true });
  await loadSeenGuids();
  startLoop();
  log('✅ Monitoring started');
}

function stopMonitoring() {
  monitoring = false;
  stopLoop();
  chrome.runtime.sendMessage({ type: 'SET_MONITOR_ACTIVE', value: false });
  log('⏹️ Monitoring stopped');
}

// 10. Wait for CRM shell
function waitForShell() {
  return new Promise(res => {
    const check = () => !!(
      document.querySelector('[title="Dashboard Selector"]') ||
      document.querySelector('#tab-id-0') ||
      document.querySelector('[id*="ApplicationRibbon"]') ||
      document.querySelector('nav[role="navigation"]')
    );
    if (check()) { res(); return; }
    const obs = new MutationObserver(() => { if (check()) { obs.disconnect(); res(); } });
    obs.observe(document.body || document.documentElement, { childList: true, subtree: true });
    setTimeout(() => { obs.disconnect(); res(); }, 30000);
  });
}

// 11. Init (FIXED: Calls setupDashboardAndMonitor)
async function init() {
  log('🚀 Init on', location.href);
  await waitForShell();
  chrome.storage.local.get(['monitorActive'], r => {
    if (r.monitorActive === false) { 
      log('Monitor disabled - standby'); 
      return; 
    }
    setupDashboardAndMonitor(); 
  });
}

// 12. Messages from popup / background
chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg.type === 'START_MONITORING') { 
    startMonitoring();  
    sendResponse({ ok: true }); 
  }
  if (msg.type === 'STOP_MONITORING') { 
    stopMonitoring();   
    sendResponse({ ok: true }); 
  }
  if (msg.type === 'INITIALIZE_AND_MONITOR') {
    setupDashboardAndMonitor().then(() => sendResponse({ ok: true }));
    return true; // async
  }
  if (msg.type === 'GET_CONTENT_STATUS') {
    chrome.storage.local.get(['liveCount'], r => {
      sendResponse({ monitoring, seenCount: seenGuids.size, activeCount: activeGuids.size, liveCount: r.liveCount || 0 });
    });
    return true; // async
  }
});

// Boot
if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', init);
} else {
  init();
}
})();