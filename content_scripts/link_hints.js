// Link hinting for f/F. Hints are coordinated across all frames in a tab by the background page.
// Only two modes are supported: open in the current tab (f) and open in a new background tab (F).

const LINK_HINT_CHARACTERS = "sadfjklewcmpgh";
const IS_MAC = /Mac/.test(navigator.userAgent);

const siteSpecificClickables = {
  "drive.google.com": {
    selector: '[role="row"][jsaction*="dblclick:"], [role="gridcell"][jsaction*="dblclick:"]',
    activation: "doubleClick",
  },
  "docs.google.com": {
    selector: '[role="listbox"] [role="option"]',
    activation: "clickCenter",
  },
};

function siteSpecificRule(element) {
  const rule = siteSpecificClickables[globalThis.location.host];
  return rule != null && element.matches?.(rule.selector) ? rule : null;
}

function descendantAtCenter(element) {
  const rect = element.getBoundingClientRect();
  const x = rect.left + rect.width / 2;
  const y = rect.top + rect.height / 2;
  const descendant = document.elementFromPoint(x, y);
  return (descendant != element && element.contains(descendant)) ? descendant : element;
}

function simulateClickForSite(element, modifiers) {
  switch (siteSpecificRule(element)?.activation) {
    case "doubleClick":
      return DomUtils.simulateDoubleClick(element, modifiers);
    case "clickCenter":
      return DomUtils.simulateClick(descendantAtCenter(element), modifiers);
    default:
      return DomUtils.simulateClick(element, modifiers);
  }
}

class HintMarker {
  constructor() {
    this.hintDescriptor = null;
    this.localHint = null;
    this.hintString = "";
    this.markerRect = null;
    this.element = null;
    this.stableSortCount = 0;
  }

  isLocalMarker() {
    return this.localHint != null;
  }
}

class LocalHint {
  constructor(o) {
    this.element = o.element;
    this.image = o.image;
    this.rect = o.rect;
    this.secondClassCitizen = o.secondClassCitizen;
    this.possibleFalsePositive = o.possibleFalsePositive;
    this.reason = o.reason;
  }
}

const OPEN_IN_CURRENT_TAB = {
  name: "open-in-current-tab",
  keyLabel: "f",
  statusLabel: "open in current tab",
};

const OPEN_IN_NEW_BG_TAB = {
  name: "open-in-new-background-tab",
  keyLabel: "F",
  statusLabel: "open in new background tab",
  clickModifiers: { metaKey: IS_MAC, ctrlKey: !IS_MAC },
};

const linkHintModes = [
  OPEN_IN_CURRENT_TAB,
  OPEN_IN_NEW_BG_TAB,
];

function setMarkerText(element, text) {
  const spans = [];
  for (const char of text) {
    const span = DomUtils.createElement("span");
    span.className = "vimium-reset";
    span.textContent = char;
    spans.push(span);
  }
  element.replaceChildren(...spans);
}

function sendBackgroundRequest(request) {
  return chrome.runtime.sendMessage(request);
}

const HintCoordinator = {
  onExit: [],
  localHints: null,
  localHintDescriptors: null,
  linkHintsMode: null,
  selfFrameId: null,
  originatingFrameId: null,
  sessionId: null,
  mySessionId: null,
  closedSessionIds: new Set(),
  collecting: false,
  pendingEvents: [],

  sendMessage(messageType, request = {}) {
    chrome.runtime.sendMessage(
      Object.assign(
        { handler: "broadcastLinkHintsMessage", messageType, sessionId: this.sessionId },
        request,
      ),
    ).catch(() => {});
  },

  isCapturingKeys() {
    return this.collecting || this.linkHintsMode != null;
  },

  hasActiveMode() {
    return this.linkHintsMode != null;
  },

  bufferKeyDown(event) {
    this.pendingEvents.push({
      key: event.key,
      code: event.code,
      repeat: event.repeat,
      shiftKey: event.shiftKey,
      ctrlKey: event.ctrlKey,
      altKey: event.altKey,
      metaKey: event.metaKey,
    });
  },

  prepareToActivateMode(mode) {
    this.collecting = true;
    this.pendingEvents = [];
    this.onExit = [];
    this.originatingFrameId = globalThis.frameId;
    this.sessionId = `${Date.now()}-${Math.random()}`;
    this.mySessionId = this.sessionId;
    StatusBar.show("Collecting hints…", { persistent: true });
    const modeIndex = linkHintModes.indexOf(mode);
    sendBackgroundRequest({
      handler: "prepareToActivateLinkHintsMode",
      modeIndex,
      sessionId: this.sessionId,
    }).then((response) => {
      if (response?.error) {
        throw new Error(response.error);
      }
    }).catch(() => {
      if (this.collecting) {
        this.collecting = false;
        this.pendingEvents = [];
        StatusBar.show("Unable to collect links");
      }
    });
  },

  getHintDescriptors() {
    if (globalThis.vimiumDisabled === true) {
      return [];
    }
    if (!DomUtils.isReady() || DomUtils.windowIsTooSmall()) {
      this.localHints = [];
      this.localHintDescriptors = [];
      return [];
    }
    this.localHints = LocalHints.getLocalHints();
    this.localHintDescriptors = this.localHints.map((_, localIndex) => ({
      frameId: globalThis.frameId ?? this.selfFrameId,
      localIndex,
    }));
    return this.localHintDescriptors;
  },

  rememberClosedSession(sessionId) {
    if (sessionId == null) {
      return;
    }
    this.closedSessionIds.add(sessionId);
    if (this.closedSessionIds.size > 20) {
      this.closedSessionIds.delete(this.closedSessionIds.values().next().value);
    }
  },

  activateMode(
    { frameId, originatingFrameId, modeIndex, frameIdToHintDescriptors, sessionId },
  ) {
    if (globalThis.vimiumDisabled === true) {
      return;
    }
    if (sessionId != null && this.closedSessionIds.has(sessionId)) {
      return;
    }
    if (this.mySessionId != null && sessionId != null && sessionId !== this.mySessionId) {
      return;
    }
    this.collecting = false;
    this.selfFrameId = frameId;
    this.originatingFrameId = originatingFrameId;
    this.sessionId = sessionId ?? this.sessionId;
    if (frameId !== originatingFrameId) {
      this.onExit = [];
    }

    frameIdToHintDescriptors = Object.assign({}, frameIdToHintDescriptors);
    frameIdToHintDescriptors[frameId] = this.localHintDescriptors || [];
    this.localHintDescriptors = null;

    const hintDescriptors = [];
    const frameIds = Object.keys(frameIdToHintDescriptors).sort();
    for (const id of frameIds) {
      hintDescriptors.push(...(frameIdToHintDescriptors[id] || []));
    }

    if (hintDescriptors.length === 0) {
      this.localHints = null;
      this.linkHintsMode = null;
      if (frameId === originatingFrameId) {
        StatusBar.show("No links to select");
      }
      return;
    }

    const mode = linkHintModes[modeIndex] ?? OPEN_IN_CURRENT_TAB;
    this.linkHintsMode = new LinkHintsMode(hintDescriptors, mode, frameId === originatingFrameId);

    const pending = this.pendingEvents;
    this.pendingEvents = [];
    for (const event of pending) {
      if (!this.linkHintsMode) {
        break;
      }
      this.linkHintsMode.handleKeyDown(event);
    }
  },

  getLocalHint(hintDescriptor) {
    return this.localHints ? this.localHints[hintDescriptor.localIndex] : null;
  },

  handleKeyDown(event) {
    if (this.collecting) {
      if (event.key === "Escape") {
        this.cancel();
        return;
      }
      this.bufferKeyDown(event);
      return;
    }
    if (this.linkHintsMode) {
      this.linkHintsMode.handleKeyDown(event);
    }
  },

  updateKeyState({ hintKeystrokeQueue }) {
    if (this.linkHintsMode) {
      this.linkHintsMode.updateKeyState({ hintKeystrokeQueue });
    }
  },

  rotateHints() {
    if (this.linkHintsMode) {
      this.linkHintsMode.rotateHints();
    }
  },

  finish(isSuccess) {
    if (this.linkHintsMode == null) {
      return;
    }
    this.sendMessage("exit", { isSuccess });
    this.exitLocal(isSuccess);
  },

  cancel() {
    if (this.linkHintsMode != null) {
      this.finish(false);
    } else if (this.collecting) {
      this.collecting = false;
      this.pendingEvents = [];
      this.localHints = null;
      this.localHintDescriptors = null;
      this.rememberClosedSession(this.sessionId);
      this.sendMessage("exit", { isSuccess: false });
      if (globalThis.frameId == null || globalThis.frameId === this.originatingFrameId) {
        StatusBar.hide();
      }
      this.mySessionId = null;
      this.sessionId = null;
      this.originatingFrameId = null;
    }
  },

  exitLocal(isSuccess, sessionId = this.sessionId) {
    const frameId = this.selfFrameId ?? globalThis.frameId;
    const wasOrigin = (frameId != null) && (frameId === this.originatingFrameId);
    const mode = this.linkHintsMode;
    this.linkHintsMode = null;
    if (mode) {
      mode.deactivateMode();
    }
    this.localHints = null;
    this.localHintDescriptors = null;
    this.collecting = false;
    this.pendingEvents = [];
    if (wasOrigin) {
      StatusBar.hide();
    }
    const callbacks = this.onExit;
    this.onExit = [];
    for (const callback of callbacks) {
      callback(isSuccess);
    }
    this.rememberClosedSession(sessionId);
    this.selfFrameId = null;
    this.originatingFrameId = null;
  },

  willHandleMessage(messageType) {
    return ["getHintDescriptors", "activateMode", "updateKeyState", "rotateHints", "exit"]
      .includes(messageType);
  },

  handleMessage(request) {
    switch (request.messageType) {
      case "getHintDescriptors":
        return this.getHintDescriptors();
      case "activateMode":
        return this.activateMode(request);
      case "updateKeyState":
        return this.updateKeyState(request);
      case "rotateHints":
        return this.rotateHints();
      case "exit":
        return this.exitLocal(request.isSuccess, request.sessionId);
      default:
        return undefined;
    }
  },
};

const LinkHints = {
  activateMode(modeIndex) {
    const mode = linkHintModes[modeIndex] ?? OPEN_IN_CURRENT_TAB;
    HintCoordinator.prepareToActivateMode(mode);
  },
};

class AlphabetHints {
  constructor() {
    this.linkHintCharacters = LINK_HINT_CHARACTERS.toLowerCase();
    this.hintKeystrokeQueue = [];
  }

  fillInMarkers(hintMarkers) {
    const hintStrings = this.hintStrings(hintMarkers.length);
    if (hintMarkers.length !== hintStrings.length) {
      console.warn("Unable to generate link hint strings.");
      return;
    }
    for (let i = 0; i < hintMarkers.length; i++) {
      const marker = hintMarkers[i];
      marker.hintString = hintStrings[i];
      if (marker.isLocalMarker()) {
        setMarkerText(marker.element, marker.hintString.toUpperCase());
      }
    }
  }

  hintStrings(linkCount) {
    let hints = [""];
    let offset = 0;
    while (((hints.length - offset) < linkCount) || (hints.length === 1)) {
      const hint = hints[offset++];
      for (const ch of this.linkHintCharacters) {
        hints.push(ch + hint);
      }
    }
    hints = hints.slice(offset, offset + linkCount);
    return hints.sort().map((str) => str.split("").reverse().join(""));
  }

  getMatchingHints(hintMarkers) {
    const matchString = this.hintKeystrokeQueue.join("");
    return {
      linksMatched: hintMarkers.filter((m) => m.hintString.startsWith(matchString)),
    };
  }

  pushKeyChar(keyChar) {
    this.hintKeystrokeQueue.push(keyChar);
  }

  popKeyChar() {
    return this.hintKeystrokeQueue.pop();
  }
}

function activateLocalHint(localHint, mode) {
  const element = localHint.element;
  if (!element) {
    return;
  }

  if (localHint.reason === "Frame.") {
    globalThis.focus();
    return;
  }
  if (localHint.reason === "Scroll.") {
    Scroller.setActivatedElement(element);
    return;
  }
  if (localHint.reason === "Open.") {
    element.open = !element.open;
    return;
  }
  if (DomUtils.isSelectable(element)) {
    globalThis.focus();
    DomUtils.simulateSelect(element);
    return;
  }

  const nodeName = element.nodeName.toLowerCase();
  if (["input", "select", "object", "embed"].includes(nodeName)) {
    element.focus();
  }
  simulateClickForSite(element, mode.clickModifiers || {});
}

class LinkHintsMode {
  constructor(hintDescriptors, mode, isOriginatingFrame) {
    this.mode = mode;
    this.isOriginatingFrame = isOriginatingFrame;
    this.containerEl = null;
    this.stableSortCount = 0;
    this.markerMatcher = new AlphabetHints();
    this.hintMarkers = hintDescriptors.map((desc) => this.createMarkerFor(desc));
    this.markerMatcher.fillInMarkers(this.hintMarkers);
    this.renderHints();
    this.setIndicator();
  }

  createMarkerFor(desc) {
    const marker = new HintMarker();
    const isLocalMarker = desc.frameId === HintCoordinator.selfFrameId;
    if (isLocalMarker) {
      const localHint = HintCoordinator.getLocalHint(desc);
      if (localHint) {
        const el = DomUtils.createElement("div");
        el.style.left = localHint.rect.left + "px";
        el.style.top = localHint.rect.top + "px";
        el.className = "vimium-reset internal-vimium-hint-marker vimiumHintMarker";
        marker.element = el;
        marker.localHint = localHint;
      }
    }
    marker.hintDescriptor = desc;
    marker.stableSortCount = ++this.stableSortCount;
    return marker;
  }

  renderHints() {
    if (this.containerEl == null) {
      const div = DomUtils.createElement("div");
      div.id = "vimium-hint-marker-container";
      div.className = "vimium-reset";
      this.containerEl = div;
      document.documentElement.appendChild(div);
    }

    const markerEls = this.hintMarkers
      .filter((m) => m.isLocalMarker() && m.element)
      .map((m) => m.element);
    for (const el of markerEls) {
      this.containerEl.appendChild(el);
    }

    const hasPopoverSupport = this.containerEl.showPopover != null;
    if (hasPopoverSupport) {
      this.containerEl.popover = "manual";
      try {
        this.containerEl.showPopover();
      } catch {
        // It is already showing.
      }
      Object.assign(this.containerEl.style, {
        top: 0,
        left: 0,
        position: "absolute",
        display: "block",
        width: "100%",
        height: "100%",
        overflow: "visible",
      });
    }
  }

  setIndicator() {
    if (!this.isOriginatingFrame) {
      return;
    }
    const typed = this.markerMatcher.hintKeystrokeQueue.join("");
    const typedText = typed ? ` · typed: ${typed}` : "";
    StatusBar.show(
      `${this.mode.keyLabel} — link hints (${this.mode.statusLabel})${typedText} · type hint · Backspace · Esc`,
      { persistent: true },
    );
  }

  handleKeyDown(event) {
    if (event.repeat) {
      return;
    }

    if (event.key === "Escape") {
      HintCoordinator.cancel();
      return;
    }

    if (event.key === "Backspace" || event.key === "Delete") {
      if (this.markerMatcher.popKeyChar()) {
        this.updateVisibleMarkers();
      } else {
        HintCoordinator.finish(false);
        if (this.isOriginatingFrame) {
          StatusBar.show("Cancelled");
        }
      }
      return;
    }

    if (event.ctrlKey || event.metaKey || event.altKey) {
      return;
    }

    if ((event.key === " ") || (event.code === "Space")) {
      HintCoordinator.sendMessage("rotateHints");
      return;
    }

    if (event.key.length === 1) {
      this.markerMatcher.pushKeyChar(event.key.toLowerCase());
      this.updateVisibleMarkers();
    }
  }

  updateVisibleMarkers() {
    HintCoordinator.sendMessage("updateKeyState", {
      hintKeystrokeQueue: [...this.markerMatcher.hintKeystrokeQueue],
    });
  }

  updateKeyState({ hintKeystrokeQueue }) {
    this.markerMatcher.hintKeystrokeQueue = [...(hintKeystrokeQueue || [])];
    const { linksMatched } = this.markerMatcher.getMatchingHints(this.hintMarkers);

    if (linksMatched.length === 0) {
      if (this.isOriginatingFrame) {
        HintCoordinator.finish(false);
        StatusBar.show("No matching link");
      } else {
        this.removeHintMarkers();
      }
    } else if (linksMatched.length === 1) {
      this.activateLink(linksMatched[0]);
    } else {
      for (const marker of this.hintMarkers) {
        this.hideMarker(marker);
      }
      for (const matched of linksMatched) {
        this.showMarker(matched, this.markerMatcher.hintKeystrokeQueue.length);
      }
      this.setIndicator();
    }
  }

  rotateHints() {
    const partition = (array, predicate) => {
      const a = [];
      const b = [];
      for (const item of array) {
        (predicate(item) ? a : b).push(item);
      }
      return [a, b];
    };

    const [localMarkers, otherMarkers] = partition(
      this.hintMarkers,
      (m) => m.isLocalMarker() && m.element && (m.element.style.display !== "none"),
    );

    for (const marker of localMarkers) {
      if (marker.markerRect == null) {
        marker.markerRect = marker.element.getClientRects()[0];
      }
    }

    let stacks = [];
    for (const marker of localMarkers) {
      let stackForThisMarker = null;
      const results = [];
      for (const stack of stacks) {
        const overlaps = stack.some((other) =>
          marker.markerRect && other.markerRect &&
          Rect.intersects(marker.markerRect, other.markerRect)
        );
        if (overlaps && (stackForThisMarker == null)) {
          stack.push(marker);
          stackForThisMarker = stack;
          results.push(stack);
        } else if (overlaps && (stackForThisMarker != null)) {
          stackForThisMarker.push(...stack);
          continue;
        } else {
          results.push(stack);
        }
      }
      stacks = results;
      if (stackForThisMarker == null) {
        stacks.push([marker]);
      }
    }

    let newMarkers = [];
    for (let stack of stacks) {
      if (stack.length > 1) {
        stack = stack.splice(-1, 1).concat(stack);
      }
      newMarkers.push(...stack);
    }
    newMarkers = newMarkers.concat(otherMarkers);
    this.hintMarkers = newMarkers;
    this.renderHints();
  }

  showMarker(linkMarker, matchingCharCount) {
    if (!linkMarker.isLocalMarker() || !linkMarker.element) {
      return;
    }
    linkMarker.element.style.display = "";
    const children = linkMarker.element.childNodes;
    for (let j = 0; j < children.length; j++) {
      children[j].classList.toggle("matchingCharacter", j < matchingCharCount);
    }
  }

  hideMarker(marker) {
    if (marker.isLocalMarker() && marker.element) {
      marker.element.style.display = "none";
    }
  }

  activateLink(linkMatched) {
    this.removeHintMarkers();

    if (!linkMatched.isLocalMarker()) {
      return;
    }
    const localHint = linkMatched.localHint;
    HintCoordinator.onExit.push((isSuccess) => {
      if (isSuccess) {
        activateLocalHint(localHint, this.mode);
      }
    });
    // The frame containing the selected hint coordinates the successful exit.
    HintCoordinator.finish(true);
  }

  removeHintMarkers() {
    if (this.containerEl) {
      DomUtils.removeElement(this.containerEl);
    }
    this.containerEl = null;
  }

  deactivateMode() {
    this.removeHintMarkers();
  }
}

const LocalHints = {
  getLocalHintsForElement(element) {
    const tagName = element.tagName.toLowerCase?.() || "";
    let isClickable = false;
    let onlyHasTabIndex = false;
    let possibleFalsePositive = false;
    const hints = [];
    const imageMapAreas = [];
    let reason = null;

    if (tagName === "img") {
      let mapName = element.getAttribute("usemap");
      if (mapName) {
        const imgClientRects = element.getClientRects();
        mapName = mapName.replace(/^#/, "").replace('"', '\\"');
        const map = document.querySelector(`map[name="${mapName}"]`);
        if (map && (imgClientRects.length > 0)) {
          isClickable = true;
          const areas = map.getElementsByTagName("area");
          let areasAndRects = DomUtils.getClientRectsForAreas(imgClientRects[0], areas);
          areasAndRects = areasAndRects.map((o) => Object.assign(o, { image: element }));
          imageMapAreas.push(...areasAndRects);
        }
      }
    }

    const ariaDisabled = element.getAttribute("aria-disabled");
    if (ariaDisabled && ["", "true"].includes(ariaDisabled.toLowerCase())) {
      return [];
    }

    if (!this.checkForAngularJs) {
      this.checkForAngularJs = (function () {
        const angularElements = document.getElementsByClassName("ng-scope");
        if (angularElements.length === 0) {
          return () => false;
        }
        const ngAttributes = [];
        for (const prefix of ["", "data-", "x-"]) {
          for (const separator of ["-", ":", "_"]) {
            ngAttributes.push(`${prefix}ng${separator}click`);
          }
        }
        return function (element) {
          for (const attribute of ngAttributes) {
            if (element.hasAttribute(attribute)) {
              return true;
            }
          }
          return false;
        };
      })();
    }

    if (!isClickable) {
      isClickable = this.checkForAngularJs(element);
    }

    if (element.hasAttribute("onclick")) {
      isClickable = true;
    } else {
      const role = element.getAttribute("role");
      const clickableRoles = [
        "button",
        "tab",
        "link",
        "checkbox",
        "menuitem",
        "menuitemcheckbox",
        "menuitemradio",
        "radio",
        "textbox",
      ];
      if (role != null && clickableRoles.includes(role.toLowerCase())) {
        isClickable = true;
      } else {
        const contentEditable = element.getAttribute("contentEditable");
        if (
          contentEditable != null &&
          ["", "contenteditable", "true"].includes(contentEditable.toLowerCase())
        ) {
          isClickable = true;
        }
      }
    }

    if (!isClickable && element.hasAttribute("jsaction")) {
      const jsactionRules = element.getAttribute("jsaction").split(";");
      for (const jsactionRule of jsactionRules) {
        const ruleSplit = jsactionRule.trim().split(":");
        if ((ruleSplit.length >= 1) && (ruleSplit.length <= 2)) {
          const [eventType, handler] = ruleSplit.length === 1 ? ["click", ruleSplit[0]] : ruleSplit;
          const [namespace, actionName] = handler.trim().split(".");
          const isInactive = ["none", "_"].includes(namespace) || (actionName === "_");
          if (!isClickable) {
            isClickable = (eventType === "click") && !isInactive;
          }
        }
      }
    }

    if (!isClickable && siteSpecificRule(element)) {
      isClickable = true;
    }

    switch (tagName) {
      case "a":
        isClickable = true;
        break;
      case "textarea":
        isClickable ||= !element.disabled && !element.readOnly;
        break;
      case "input":
        isClickable ||= !((element.getAttribute("type")?.toLowerCase() === "hidden") ||
          element.disabled ||
          (element.readOnly && DomUtils.isSelectable(element)));
        break;
      case "button":
      case "select":
        isClickable ||= !element.disabled;
        break;
      case "object":
      case "embed":
        isClickable = true;
        break;
      case "label":
        isClickable ||= (element.control != null) &&
          !element.control.disabled &&
          (this.getLocalHintsForElement(element.control).length === 0);
        break;
      case "body":
        isClickable ||= (element === document.body) && !windowIsFocused() &&
            (globalThis.innerWidth > 3) && (globalThis.innerHeight > 3) &&
            (document.body?.tagName.toLowerCase() !== "frameset")
          ? (reason = "Frame.")
          : undefined;
        isClickable ||= (element === document.body) && windowIsFocused() &&
            Scroller.isScrollableElement(element)
          ? (reason = "Scroll.")
          : undefined;
        break;
      case "img":
        isClickable ||= ["zoom-in", "zoom-out"].includes(element.style.cursor);
        break;
      case "div":
      case "ol":
      case "ul":
        isClickable ||=
          (element.clientHeight < element.scrollHeight) && Scroller.isScrollableElement(element)
            ? (reason = "Scroll.")
            : undefined;
        break;
      case "details":
        isClickable = true;
        reason = "Open.";
        break;
    }

    if (!isClickable) {
      const className = element.getAttribute("class")?.toLowerCase();
      if (className?.includes("button") || className?.includes("btn")) {
        isClickable = true;
        possibleFalsePositive = true;
      }
    }

    if (tagName === "span") {
      possibleFalsePositive = true;
    }

    const tabIndexValue = element.getAttribute("tabindex");
    const tabIndex = tabIndexValue ? parseInt(tabIndexValue) : -1;
    if (!isClickable && !(tabIndex < 0) && !isNaN(tabIndex)) {
      isClickable = true;
      onlyHasTabIndex = true;
    }

    if (isClickable) {
      if (imageMapAreas.length > 0) {
        const mapHints = imageMapAreas.map((areaAndRect) => {
          return new LocalHint({
            element: areaAndRect.element,
            image: element,
            rect: areaAndRect.rect,
            secondClassCitizen: onlyHasTabIndex,
            possibleFalsePositive,
            reason,
          });
        });
        hints.push(...mapHints);
      } else {
        const clientRect = DomUtils.getVisibleClientRect(element, true);
        if (clientRect !== null) {
          hints.push(new LocalHint({
            element,
            rect: clientRect,
            secondClassCitizen: onlyHasTabIndex,
            possibleFalsePositive,
            reason,
          }));
        }
      }
    }

    return hints;
  },

  getElementFromPoint(x, y, root = document, stack = []) {
    const element = root.elementsFromPoint
      ? root.elementsFromPoint(x, y)[0]
      : root.elementFromPoint(x, y);

    if (stack.includes(element)) {
      return element;
    }
    stack.push(element);

    if (element && element.shadowRoot) {
      return this.getElementFromPoint(x, y, element.shadowRoot, stack) || element;
    }
    return element;
  },

  getLocalHints() {
    if (!document.documentElement) {
      return [];
    }

    const getAllElements = (root, elements = []) => {
      for (const element of Array.from(root.querySelectorAll("*"))) {
        elements.push(element);
        if (element.shadowRoot) {
          getAllElements(element.shadowRoot, elements);
        }
      }
      return elements;
    };

    const elements = getAllElements(document.documentElement);
    let localHints = [];

    for (const element of elements) {
      const hints = this.getLocalHintsForElement(element);
      localHints.push(...hints);
    }

    localHints = localHints.reverse();

    const descendantsToCheck = [1, 2, 3];
    localHints = localHints.filter((hint, position) => {
      if (!hint.possibleFalsePositive) {
        return true;
      }
      const lookbackWindow = 6;
      let index = Math.max(0, position - lookbackWindow);
      while (index < position) {
        let candidateDescendant = localHints[index].element;
        for (const _ of descendantsToCheck) {
          candidateDescendant = candidateDescendant?.parentElement;
          if (candidateDescendant === hint.element) {
            return false;
          }
        }
        index += 1;
      }
      return true;
    });

    const nonOverlappingHints = localHints.filter((hint) => {
      if (hint.secondClassCitizen) {
        return false;
      }
      const rect = hint.rect;

      const elementFromMiddlePoint = this.getElementFromPoint(
        rect.left + (rect.width * 0.5),
        rect.top + (rect.height * 0.5),
      );
      const hasIntersection = elementFromMiddlePoint &&
        (hint.element.contains(elementFromMiddlePoint) ||
          elementFromMiddlePoint.contains(hint.element));
      if (hasIntersection) {
        return true;
      }

      if (hint.element.localName == "area" && elementFromMiddlePoint == hint.image) {
        return true;
      }

      const verticalCoords = [rect.top + 0.1, rect.bottom - 0.1];
      const horizontalCoords = [rect.left + 0.1, rect.right - 0.1];
      for (const verticalCoord of verticalCoords) {
        for (const horizontalCoord of horizontalCoords) {
          const elementFromPoint = this.getElementFromPoint(horizontalCoord, verticalCoord);
          const hasIntersection2 = elementFromPoint &&
            (hint.element.contains(elementFromPoint) || elementFromPoint.contains(hint.element));
          if (hasIntersection2) {
            return true;
          }
        }
      }
      return false;
    });

    nonOverlappingHints.reverse();

    const { top, left } = DomUtils.getViewportTopLeft();
    for (const hint of nonOverlappingHints) {
      hint.rect.top += top;
      hint.rect.left += left;
    }

    return nonOverlappingHints;
  },
};

Object.assign(globalThis, {
  LinkHints,
  HintCoordinator,
  LinkHintsMode,
  LocalHints,
  AlphabetHints,
});
