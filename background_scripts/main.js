// Minimal background page: coordinate link hints and per-tab enable/disable state.

const LINK_HINTS_TIMEOUT_MS = 3000;
const ENABLED_TITLE = "Vimium light — click to disable on this tab";
const DISABLED_TITLE = "Vimium light disabled on this tab — click to enable";

function withTimeout(promise, ms) {
  let timer;
  const timeout = new Promise((_resolve, reject) => {
    timer = setTimeout(() => reject(new Error(`Timed out after ${ms}ms`)), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

async function getFrameIdsForTab(tabId) {
  const frames = await chrome.webNavigation.getAllFrames({ tabId });
  return frames ? frames.map((frame) => frame.frameId) : [];
}

const DISABLED_TABS_STORAGE_KEY = "disabledTabs";

const activeHintSessions = new Map();
const disabledTabs = new Set();

const disabledTabsReady = chrome.storage?.session
  ? chrome.storage.session.get(DISABLED_TABS_STORAGE_KEY).then((result) => {
    const tabIds = result?.[DISABLED_TABS_STORAGE_KEY];
    if (Array.isArray(tabIds)) {
      for (const tabId of tabIds) {
        disabledTabs.add(tabId);
      }
    }
  }).catch(() => {})
  : Promise.resolve();

async function ensureDisabledTabsLoaded() {
  await disabledTabsReady;
}

async function saveDisabledTabs() {
  if (!chrome.storage?.session) {
    return;
  }
  try {
    await chrome.storage.session.set({
      [DISABLED_TABS_STORAGE_KEY]: [...disabledTabs],
    });
  } catch {
    // The background page may be shutting down; in-memory state still applies.
  }
}

async function sendMessageToTabFrames(tabId, message) {
  let frameIds;
  try {
    frameIds = await getFrameIdsForTab(tabId);
  } catch {
    return;
  }
  await Promise.all(
    frameIds.map((frameId) => chrome.tabs.sendMessage(tabId, message, { frameId }).catch(() => {})),
  );
}

async function updateTabAction(tabId, disabled) {
  await Promise.all([
    chrome.action.setBadgeText({ tabId, text: disabled ? "OFF" : "" }),
    chrome.action.setBadgeBackgroundColor({ tabId, color: "#666666" }),
    chrome.action.setTitle({ tabId, title: disabled ? DISABLED_TITLE : ENABLED_TITLE }),
  ]);
}

async function toggleVimiumForTab(tabId) {
  if (tabId == null) {
    return false;
  }
  await ensureDisabledTabsLoaded();
  const disabled = !disabledTabs.has(tabId);
  if (disabled) {
    disabledTabs.add(tabId);
    activeHintSessions.delete(tabId);
  } else {
    disabledTabs.delete(tabId);
  }
  await Promise.all([
    saveDisabledTabs(),
    sendMessageToTabFrames(tabId, { handler: "setVimiumDisabled", disabled }),
    updateTabAction(tabId, disabled),
  ]);
  return disabled;
}

const HintCoordinator = {
  broadcastLinkHintsMessage(request, sender) {
    const tabId = sender.tab.id;
    const activeSession = activeHintSessions.get(tabId);
    if (
      request.sessionId != null && activeSession != null && activeSession !== request.sessionId
    ) {
      return;
    }
    if (request.messageType !== "exit" && request.sessionId != null && activeSession == null) {
      return;
    }
    if (request.messageType === "exit") {
      if (activeSession === request.sessionId) {
        activeHintSessions.delete(tabId);
      }
    }
    chrome.tabs.sendMessage(
      tabId,
      Object.assign({}, request, { handler: "linkHintsMessage" }),
    ).catch(() => {});
  },

  async prepareToActivateLinkHintsMode(tabId, originatingFrameId, { modeIndex, sessionId }) {
    await ensureDisabledTabsLoaded();
    if (disabledTabs.has(tabId)) {
      return;
    }
    activeHintSessions.set(tabId, sessionId);
    const frameIds = await getFrameIdsForTab(tabId);
    if (disabledTabs.has(tabId) || activeHintSessions.get(tabId) !== sessionId) {
      return;
    }

    const promises = frameIds.map(async (frameId) => {
      let promise = chrome.tabs.sendMessage(
        tabId,
        {
          handler: "linkHintsMessage",
          messageType: "getHintDescriptors",
          modeIndex,
        },
        { frameId },
      );
      promise = withTimeout(promise, LINK_HINTS_TIMEOUT_MS).catch(() => undefined);
      const descriptors = await promise;
      return { frameId, descriptors };
    });

    const responses = (await Promise.all(promises))
      .filter((response) => response?.descriptors != null);

    if (disabledTabs.has(tabId) || activeHintSessions.get(tabId) !== sessionId) {
      return;
    }

    const frameIdToDescriptors = {};
    for (const { frameId, descriptors } of responses) {
      frameIdToDescriptors[frameId] = descriptors;
    }

    await Promise.all(responses.map(({ frameId }) => {
      if (disabledTabs.has(tabId) || activeHintSessions.get(tabId) !== sessionId) {
        return;
      }
      // Don't send this frame's own descriptors back to it; it already has them locally.
      const outgoing = Object.assign({}, frameIdToDescriptors);
      delete outgoing[frameId];
      return chrome.tabs.sendMessage(
        tabId,
        {
          handler: "linkHintsMessage",
          messageType: "activateMode",
          frameId,
          originatingFrameId,
          frameIdToHintDescriptors: outgoing,
          modeIndex,
          sessionId,
        },
        { frameId },
      ).catch(() => {});
    }));
  },
};

chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
  if (request == null || request.handler == null) {
    return false;
  }
  if (request.handler === "initializeFrame") {
    const tabId = sender.tab?.id;
    if (tabId == null) {
      sendResponse({ frameId: sender.frameId, disabled: false });
      return false;
    }
    ensureDisabledTabsLoaded().then(async () => {
      const disabled = disabledTabs.has(tabId);
      // A top-level navigation resets the per-tab action UI, so restore it for disabled tabs.
      if (disabled && sender.frameId === 0) {
        await updateTabAction(tabId, true).catch(() => {});
      }
      sendResponse({ frameId: sender.frameId, disabled });
    });
    return true;
  }
  if (sender.tab == null) {
    return false;
  }

  switch (request.handler) {
    case "prepareToActivateLinkHintsMode":
      HintCoordinator.prepareToActivateLinkHintsMode(
        sender.tab.id,
        sender.frameId,
        request,
      ).then(() => sendResponse()).catch((error) => sendResponse({ error: String(error) }));
      return true;
    case "broadcastLinkHintsMessage":
      HintCoordinator.broadcastLinkHintsMessage(request, sender);
      sendResponse();
      return false;
    default:
      return false;
  }
});

chrome.action.onClicked.addListener((tab) => {
  if (tab?.id == null) {
    return;
  }
  toggleVimiumForTab(tab.id).catch(() => {});
});

chrome.webNavigation.onCommitted.addListener((details) => {
  if (details.frameId !== 0) {
    return;
  }
  ensureDisabledTabsLoaded().then(() => {
    if (disabledTabs.has(details.tabId)) {
      return updateTabAction(details.tabId, true);
    }
  }).catch(() => {});
});

chrome.tabs.onRemoved.addListener((tabId) => {
  activeHintSessions.delete(tabId);
  ensureDisabledTabsLoaded().then(() => {
    if (disabledTabs.delete(tabId)) {
      return saveDisabledTabs();
    }
  }).catch(() => {});
});

// Exposed so end-to-end tests can exercise toggling without clicking the browser toolbar.
globalThis.VimiumBackground = {
  toggleVimiumForTab,
  isTabDisabled: (tabId) => disabledTabs.has(tabId),
};
