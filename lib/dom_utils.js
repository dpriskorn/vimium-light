const IS_FIREFOX = /Firefox\//.test(navigator.userAgent);

const DomUtils = {
  isReady() {
    return document.readyState !== "loading";
  },

  documentReady() {
    return new Promise((resolve) => {
      if (this.isReady()) {
        resolve();
        return;
      }
      globalThis.addEventListener("DOMContentLoaded", () => resolve(), { once: true });
    });
  },

  createElement(tagName) {
    const element = document.createElement(tagName);
    if (element instanceof HTMLElement) {
      return element;
    }
    return document.createElementNS("http://www.w3.org/1999/xhtml", tagName);
  },

  removeElement(el) {
    if (el && el.parentNode) {
      el.parentNode.removeChild(el);
    }
  },

  isTopFrame() {
    return globalThis.top === globalThis.self;
  },

  getVisibleClientRect(element, testChildren) {
    if (testChildren == null) {
      testChildren = false;
    }

    const clientRects = [];
    for (const clientRect of element.getClientRects()) {
      clientRects.push(Rect.copy(clientRect));
    }

    let isInlineZeroHeight = function () {
      const elementComputedStyle = globalThis.getComputedStyle(element, null);
      const isInlineZeroFontSize =
        (elementComputedStyle.getPropertyValue("display").indexOf("inline") === 0) &&
        (elementComputedStyle.getPropertyValue("font-size") === "0px");
      isInlineZeroHeight = () => isInlineZeroFontSize;
      return isInlineZeroFontSize;
    };

    for (let clientRect of clientRects) {
      if (((clientRect.width === 0) || (clientRect.height === 0)) && testChildren) {
        for (const child of Array.from(element.children)) {
          const computedStyle = globalThis.getComputedStyle(child, null);
          const position = computedStyle.getPropertyValue("position");
          if (
            (computedStyle.getPropertyValue("float") === "none") &&
            !["absolute", "fixed"].includes(position) &&
            !((clientRect.height === 0) && isInlineZeroHeight() &&
              (computedStyle.getPropertyValue("display").indexOf("inline") === 0))
          ) {
            continue;
          }
          const childClientRect = this.getVisibleClientRect(child, true);
          if (
            (childClientRect === null) || (childClientRect.width < 3) ||
            (childClientRect.height < 3)
          ) {
            continue;
          }
          return childClientRect;
        }
      } else {
        clientRect = this.cropRectToVisible(clientRect);

        if ((clientRect === null) || (clientRect.width < 3) || (clientRect.height < 3)) {
          continue;
        }

        const computedStyle = globalThis.getComputedStyle(element, null);
        if (computedStyle.getPropertyValue("visibility") !== "visible") {
          continue;
        }

        return clientRect;
      }
    }

    return null;
  },

  cropRectToVisible(rect) {
    const boundedRect = Rect.create(
      Math.max(rect.left, 0),
      Math.max(rect.top, 0),
      rect.right,
      rect.bottom,
    );
    if (
      (boundedRect.top >= (globalThis.innerHeight - 4)) ||
      (boundedRect.left >= (globalThis.innerWidth - 4))
    ) {
      return null;
    }
    return boundedRect;
  },

  getClientRectsForAreas(imgClientRect, areaEls) {
    const rects = [];
    for (const areaEl of areaEls) {
      let x1, x2, y1, y2;
      const coords = areaEl.coords.split(",").map((coord) => parseInt(coord, 10));
      const shape = areaEl.shape.toLowerCase();
      if (["rect", "rectangle"].includes(shape)) {
        if (coords.length == 4) {
          [x1, y1, x2, y2] = coords;
        }
      } else if (["circle", "circ"].includes(shape)) {
        if (coords.length == 3) {
          const [x, y, r] = coords;
          const diff = r / Math.sqrt(2);
          x1 = x - diff;
          x2 = x + diff;
          y1 = y - diff;
          y2 = y + diff;
        }
      } else if (shape === "default") {
        if (coords.length == 2) {
          [x1, y1, x2, y2] = [0, 0, imgClientRect.width, imgClientRect.height];
        }
      } else {
        if (coords.length >= 4) {
          [x1, y1, x2, y2] = coords;
        }
      }

      let rect = Rect.translate(Rect.create(x1, y1, x2, y2), imgClientRect.left, imgClientRect.top);
      rect = this.cropRectToVisible(rect);

      const isValid = rect && !isNaN(rect.top) && !isNaN(rect.left) && !isNaN(rect.width) &&
        !isNaN(rect.height);
      if (isValid) {
        rects.push({ element: areaEl, rect });
      }
    }
    return rects;
  },

  isSelectable(element) {
    if (!element || element.nodeType !== Node.ELEMENT_NODE) {
      return false;
    }
    const unselectableTypes = [
      "button",
      "checkbox",
      "color",
      "file",
      "hidden",
      "image",
      "radio",
      "reset",
      "submit",
    ];
    const nodeName = element.nodeName.toLowerCase();
    return ((nodeName === "input") && !unselectableTypes.includes(element.type)) ||
      (nodeName === "textarea") || element.isContentEditable;
  },

  isEditable(element) {
    if (!element || element.nodeType !== Node.ELEMENT_NODE) {
      if (element && element.parentElement) {
        return this.isEditable(element.parentElement);
      }
      return false;
    }
    return this.isSelectable(element) ||
      (element.nodeName.toLowerCase() === "select") ||
      element.isContentEditable;
  },

  isFocusable(element) {
    return Boolean(element && this.isEditable(element));
  },

  simulateSelect(element) {
    element.focus();
    if ((element.tagName.toLowerCase() !== "textarea") || (element.value.indexOf("\n") < 0)) {
      try {
        if ((element.selectionStart === 0) && (element.selectionEnd === 0)) {
          element.setSelectionRange(element.value.length, element.value.length);
        }
      } catch {
        // Some input types do not support selection ranges.
      }
    }
  },

  simulateClick(element, modifiers) {
    if (modifiers == null) {
      modifiers = {};
    }
    const eventSequence = [
      "pointerover",
      "mouseover",
      "pointerdown",
      "mousedown",
      "pointerup",
      "mouseup",
      "click",
    ];
    for (const event of eventSequence) {
      this.simulateMouseEvent(event, element, modifiers);
    }
  },

  simulateDoubleClick(element, modifiers) {
    this.simulateMouseEvent("pointerover", element, modifiers);
    this.simulateMouseEvent("mouseover", element, modifiers);
    const pressSequence = ["pointerdown", "mousedown", "pointerup", "mouseup", "click"];
    for (const clickCount of [1, 2]) {
      for (const event of pressSequence) {
        this.simulateMouseEvent(event, element, modifiers, clickCount);
      }
    }
    this.simulateMouseEvent("dblclick", element, modifiers, 2);
  },

  simulateMouseEvent(event, element, modifiers, clickCount = 1) {
    if (modifiers == null) {
      modifiers = {};
    }
    if (event === "mouseout") {
      if (element == null) {
        element = this.lastHoveredElement;
      }
      this.lastHoveredElement = undefined;
      if (element == null) {
        return;
      }
    } else if (event === "mouseover") {
      this.simulateMouseEvent("mouseout", undefined, modifiers);
      this.lastHoveredElement = element;
    }

    const mouseEvent = new MouseEvent(event, {
      bubbles: true,
      cancelable: true,
      composed: true,
      view: window,
      detail: clickCount,
      ctrlKey: modifiers.ctrlKey,
      altKey: modifiers.altKey,
      shiftKey: modifiers.shiftKey,
      metaKey: modifiers.metaKey,
    });
    return element.dispatchEvent(mouseEvent);
  },

  getViewportTopLeft() {
    const box = document.documentElement;
    const style = getComputedStyle(box);
    const rect = box.getBoundingClientRect();
    if ((style.position === "static") && !/content|paint|strict/.test(style.contain || "")) {
      const marginTop = parseInt(style.marginTop) || 0;
      const marginLeft = parseInt(style.marginLeft) || 0;
      return { top: -rect.top + marginTop, left: -rect.left + marginLeft };
    }
    let clientLeft, clientTop;
    if (IS_FIREFOX) {
      clientTop = parseInt(style.borderTopWidth) || 0;
      clientLeft = parseInt(style.borderLeftWidth) || 0;
    } else {
      ({ clientTop, clientLeft } = box);
    }
    return { top: -rect.top - clientTop, left: -rect.left - clientLeft };
  },

  suppressPropagation(event) {
    event.stopImmediatePropagation();
  },

  suppressEvent(event) {
    event.preventDefault();
    this.suppressPropagation(event);
  },

  getContainingElement(element) {
    return (typeof element.getDestinationInsertionPoints === "function"
      ? element.getDestinationInsertionPoints()[0]
      : undefined) || element.parentElement;
  },

  windowIsTooSmall() {
    return (globalThis.innerWidth < 3) || (globalThis.innerHeight < 3);
  },
};

globalThis.DomUtils = DomUtils;
