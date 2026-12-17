// Minimal Vimium content script: link hints (f/F), scrolling keys, and a lightweight status HUD.

let windowHasFocus = true;

function windowIsFocused() {
  return windowHasFocus;
}

function updateWindowFocus() {
  windowHasFocus = typeof document.hasFocus == "function" ? document.hasFocus() : true;
}

function initWindowIsFocused() {
  DomUtils.documentReady().then(updateWindowFocus);
  globalThis.addEventListener(
    "focus",
    (event) => {
      if (event.target === window) {
        windowHasFocus = true;
      }
    },
    true,
  );
  globalThis.addEventListener(
    "blur",
    (event) => {
      if (event.target === window) {
        windowHasFocus = false;
      }
    },
    true,
  );
}

function eventTargetIsEditable(event) {
  const target = event.composedPath?.()[0] ?? event.target;
  return DomUtils.isEditable(target) || DomUtils.isEditable(document.activeElement);
}

function consumeEvent(event) {
  event.preventDefault();
  event.stopImmediatePropagation();
}

const SCROLL_STEP = 60;

let pendingG = false;
let pendingGTimer = null;
let stateUpdateReceived = false;

globalThis.vimiumDisabled = false;

function vimiumIsDisabled() {
  return globalThis.vimiumDisabled === true;
}

function setVimiumDisabled(disabled) {
  stateUpdateReceived = true;
  globalThis.vimiumDisabled = Boolean(disabled);
  if (globalThis.vimiumDisabled) {
    clearPendingG();
    HintCoordinator.cancel();
    StatusBar.hide();
  }
}

function clearPendingG() {
  pendingG = false;
  if (pendingGTimer != null) {
    clearTimeout(pendingGTimer);
    pendingGTimer = null;
  }
}

function startPendingG() {
  clearPendingG();
  pendingG = true;
  StatusBar.show("g … (gg: scroll to top)");
  pendingGTimer = setTimeout(() => {
    pendingG = false;
    pendingGTimer = null;
  }, STATUS_TIMEOUT_MS);
}

function onKeyDown(event) {
  if (chrome.runtime?.id == null) {
    onUnload();
    return;
  }
  if (vimiumIsDisabled()) {
    return;
  }

  if (HintCoordinator.isCapturingKeys()) {
    HintCoordinator.handleKeyDown(event);
    consumeEvent(event);
    return;
  }

  if (eventTargetIsEditable(event)) {
    return;
  }
  if (event.ctrlKey || event.altKey || event.metaKey) {
    return;
  }

  if (event.key === "g") {
    if (event.repeat) {
      consumeEvent(event);
      return;
    }
    if (pendingG) {
      clearPendingG();
      Scroller.handleKeyDown(event);
      Scroller.scrollTo("y", 0);
      StatusBar.show("gg — scroll to top");
    } else {
      Scroller.handleKeyDown(event);
      startPendingG();
    }
    consumeEvent(event);
    return;
  }

  if (pendingG) {
    clearPendingG();
  }

  let action = null;
  switch (event.key) {
    case "j":
      Scroller.handleKeyDown(event);
      Scroller.scrollBy("y", SCROLL_STEP);
      action = "j — scroll down";
      break;
    case "k":
      Scroller.handleKeyDown(event);
      Scroller.scrollBy("y", -SCROLL_STEP);
      action = "k — scroll up";
      break;
    case "h":
      Scroller.handleKeyDown(event);
      Scroller.scrollBy("x", -SCROLL_STEP);
      action = "h — scroll left";
      break;
    case "l":
      Scroller.handleKeyDown(event);
      Scroller.scrollBy("x", SCROLL_STEP);
      action = "l — scroll right";
      break;
    case "d":
      Scroller.handleKeyDown(event);
      Scroller.scrollBy("y", "viewSize", 0.5);
      action = "d — half-page down";
      break;
    case "u":
      Scroller.handleKeyDown(event);
      Scroller.scrollBy("y", "viewSize", -0.5);
      action = "u — half-page up";
      break;
    case "G":
      Scroller.handleKeyDown(event);
      Scroller.scrollTo("y", "max");
      action = "G — scroll to bottom";
      break;
    case "f":
      consumeEvent(event);
      LinkHints.activateMode(0);
      return;
    case "F":
      consumeEvent(event);
      LinkHints.activateMode(1);
      return;
  }

  if (action != null) {
    StatusBar.show(action);
    consumeEvent(event);
  }
}

function onKeyUp(event) {
  if (vimiumIsDisabled()) {
    return;
  }
  Scroller.handleKeyUp(event);
}

function onBlur(event) {
  if (event.target === window) {
    Scroller.handleBlur();
    clearPendingG();
  }
}

let listenersInstalled = false;

function installListeners() {
  if (listenersInstalled) {
    return;
  }
  listenersInstalled = true;
  // Capture key events on window so page handlers can't intercept them first.
  globalThis.addEventListener("keydown", onKeyDown, true);
  globalThis.addEventListener("keyup", onKeyUp, true);
  globalThis.addEventListener("blur", onBlur, true);
}

function removeListeners() {
  if (!listenersInstalled) {
    return;
  }
  listenersInstalled = false;
  globalThis.removeEventListener("keydown", onKeyDown, true);
  globalThis.removeEventListener("keyup", onKeyUp, true);
  globalThis.removeEventListener("blur", onBlur, true);
}

function onUnload() {
  if (listenersInstalled) {
    removeListeners();
    HintCoordinator.exitLocal(false);
    StatusBar.hide();
  }
}

function installMessageListener() {
  chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
    if (request == null) {
      return false;
    }
    if (request.handler === "setVimiumDisabled") {
      setVimiumDisabled(request.disabled);
      sendResponse({ disabled: globalThis.vimiumDisabled });
      return false;
    }
    if (
      request.handler === "linkHintsMessage" &&
      HintCoordinator.willHandleMessage(request.messageType)
    ) {
      Promise.resolve(HintCoordinator.handleMessage(request, sender)).then(
        (result) => sendResponse(result),
        () => sendResponse(undefined),
      );
      return true;
    }
    return false;
  });
}

globalThis.frameId = null;

async function initialize() {
  installMessageListener();
  installListeners();
  initWindowIsFocused();
  Scroller.init();

  try {
    const response = await chrome.runtime.sendMessage({ handler: "initializeFrame" });
    if (response && response.frameId != null) {
      globalThis.frameId = response.frameId;
    }
    if (!stateUpdateReceived) {
      setVimiumDisabled(response?.disabled);
    }
  } catch {
    // The background service worker may be temporarily unavailable; frame id remains null.
  }
}

// Exported for link hint discovery.
globalThis.windowIsFocused = windowIsFocused;

if (globalThis.window != null) {
  initialize();
}
