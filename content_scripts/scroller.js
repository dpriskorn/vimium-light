// A lightweight scrolling engine. It keeps the smooth-scroll behavior and scrollable-container
// detection that Vimium uses, but only the parts needed for j/k/h/l/d/u/gg/G.

const SMOOTH_SCROLL = true;

let activatedElement = null;

function getScrollingElement() {
  return getSpecialScrollingElement() || document.scrollingElement || document.body;
}

function getSign(val) {
  if (!val) {
    return 0;
  }
  return val < 0 ? -1 : 1;
}

const scrollProperties = {
  x: {
    axisName: "scrollLeft",
    max: "scrollWidth",
    viewSize: "clientWidth",
  },
  y: {
    axisName: "scrollTop",
    max: "scrollHeight",
    viewSize: "clientHeight",
  },
};

function getDimension(el, direction, amount) {
  if (typeof amount === "string") {
    const name = amount;
    if ((name === "viewSize") && (el === getScrollingElement())) {
      return (direction === "x") ? globalThis.innerWidth : globalThis.innerHeight;
    }
    return el[scrollProperties[direction][name]];
  }
  return amount;
}

function performScroll(element, direction, amount) {
  const axisName = scrollProperties[direction].axisName;
  const before = element[axisName];
  if (element.scrollBy) {
    const scrollArg = { behavior: "instant" };
    scrollArg[direction === "x" ? "left" : "top"] = amount;
    element.scrollBy(scrollArg);
  } else {
    element[axisName] += amount;
  }
  return element[axisName] !== before;
}

function shouldScroll(element, direction) {
  const computedStyle = globalThis.getComputedStyle(element);
  if (computedStyle.getPropertyValue(`overflow-${direction}`) === "hidden") {
    return false;
  }
  if (["hidden", "collapse"].includes(computedStyle.getPropertyValue("visibility"))) {
    return false;
  }
  if (computedStyle.getPropertyValue("display") === "none") {
    return false;
  }
  return true;
}

function doesScroll(element, direction, amount, factor) {
  let delta = (factor * getDimension(element, direction, amount)) || -1;
  delta = getSign(delta);
  return performScroll(element, direction, delta) && performScroll(element, direction, -delta);
}

function isScrollableElement(element, direction = "y", amount = 1, factor = 1) {
  return doesScroll(element, direction, amount, factor) && shouldScroll(element, direction);
}

function findScrollableElement(element, direction, amount, factor) {
  while (
    (element !== getScrollingElement()) && !isScrollableElement(element, direction, amount, factor)
  ) {
    element = DomUtils.getContainingElement(element) || getScrollingElement();
  }
  return element;
}

function firstScrollableElement(element = null) {
  if (!element) {
    const scrollingElement = getScrollingElement();
    if (doesScroll(scrollingElement, "y", 1, 1) || doesScroll(scrollingElement, "y", -1, 1)) {
      return scrollingElement;
    }
    element = document.body || scrollingElement;
  }

  if (doesScroll(element, "y", 1, 1) || doesScroll(element, "y", -1, 1)) {
    return element;
  }

  const children = Array.from(element.children)
    .map((child) => ({ element: child, rect: DomUtils.getVisibleClientRect(child) }))
    .filter((child) => child.rect);
  for (const child of children) {
    child.area = child.rect.width * child.rect.height;
  }
  for (const child of children.sort((a, b) => b.area - a.area)) {
    const el = firstScrollableElement(child.element);
    if (el) {
      return el;
    }
  }
  return null;
}

function checkVisibility(element) {
  const rect = activatedElement.getBoundingClientRect();
  if (
    (rect.bottom < 0) || (rect.top > globalThis.innerHeight) || (rect.right < 0) ||
    (rect.left > globalThis.innerWidth)
  ) {
    return activatedElement = element;
  }
}

const CoreScroller = {
  time: 0,
  lastEvent: null,
  keyDownKey: null,

  init() {
    this.time = 0;
    this.lastEvent = null;
    this.keyDownKey = null;
  },

  handleKeyDown(event) {
    this.keyDownKey = event.code;
    if (!event.repeat) {
      this.time += 1;
    }
    this.lastEvent = event;
  },

  handleKeyUp(event) {
    if (event.code === this.keyDownKey) {
      this.keyDownKey = null;
      this.time += 1;
    }
  },

  handleBlur() {
    this.time += 1;
  },

  wouldNotInitiateScroll() {
    return this.lastEvent && this.lastEvent.repeat && SMOOTH_SCROLL;
  },

  minCalibration: 0.5,
  maxCalibration: 1.6,
  calibrationBoundary: 150,

  scroll(element, direction, amount, continuous = true) {
    if (!amount) {
      return;
    }

    if (!SMOOTH_SCROLL) {
      performScroll(element, direction, amount);
      checkVisibility(element);
      return;
    }

    if (this.lastEvent != null && this.lastEvent.repeat) {
      return;
    }

    const activationTime = ++this.time;
    const myKeyIsStillDown = () => (this.time === activationTime) && (this.keyDownKey != null);

    const sign = getSign(amount);
    amount = Math.abs(amount);

    const duration = Math.max(100, 20 * Math.log(amount));

    let totalDelta = 0;
    let totalElapsed = 0.0;
    let calibration = 1.0;
    let previousTimestamp = null;

    const animate = (timestamp) => {
      if (previousTimestamp == null) {
        previousTimestamp = timestamp;
      }
      if (timestamp === previousTimestamp) {
        return requestAnimationFrame(animate);
      }

      const elapsed = timestamp - previousTimestamp;
      totalElapsed += elapsed;
      previousTimestamp = timestamp;

      if (
        myKeyIsStillDown() && (75 <= totalElapsed) &&
        (this.minCalibration <= calibration && calibration <= this.maxCalibration)
      ) {
        if ((1.05 * calibration * amount) < this.calibrationBoundary) {
          calibration *= 1.05;
        }
        if (this.calibrationBoundary < (0.95 * calibration * amount)) {
          calibration *= 0.95;
        }
      }

      let delta = Math.ceil(amount * (elapsed / duration) * calibration);
      delta = myKeyIsStillDown() ? delta : Math.max(0, Math.min(delta, amount - totalDelta));

      if (delta && performScroll(element, direction, sign * delta)) {
        totalDelta += delta;
        return requestAnimationFrame(animate);
      }
      return checkVisibility(element);
    };

    if (!continuous) {
      ++this.time;
    }

    requestAnimationFrame(animate);
  },
};

const Scroller = {
  initialized: false,

  init() {
    if (this.initialized) {
      return;
    }
    this.initialized = true;
    document.addEventListener(
      "click",
      (event) => {
        const path = event.composedPath ? event.composedPath() : event.path;
        activatedElement = path && path.length ? path[0] : event.target;
      },
      true,
    );
    CoreScroller.init();
    this.reset();
  },

  reset() {
    activatedElement = null;
  },

  setActivatedElement(element) {
    activatedElement = element;
  },

  handleKeyDown(event) {
    CoreScroller.handleKeyDown(event);
  },

  handleKeyUp(event) {
    CoreScroller.handleKeyUp(event);
  },

  handleBlur() {
    CoreScroller.handleBlur();
  },

  scrollBy(direction, amount, factor = 1, continuous = true) {
    if (!getScrollingElement() && amount instanceof Number) {
      if (direction === "x") {
        globalThis.scrollBy(amount, 0);
      } else {
        globalThis.scrollBy(0, amount);
      }
      return;
    }

    if (!activatedElement) {
      activatedElement = (getScrollingElement() && firstScrollableElement()) ||
        getScrollingElement();
    }
    if (!activatedElement) {
      return;
    }

    if (!CoreScroller.wouldNotInitiateScroll()) {
      const element = findScrollableElement(activatedElement, direction, amount, factor);
      const elementAmount = factor * getDimension(element, direction, amount);
      return CoreScroller.scroll(element, direction, elementAmount, continuous);
    }
  },

  scrollTo(direction, pos) {
    if (!activatedElement) {
      activatedElement = (getScrollingElement() && firstScrollableElement()) ||
        getScrollingElement();
    }
    if (!activatedElement) {
      return;
    }

    const element = findScrollableElement(activatedElement, direction, pos, 1);
    const amount = getDimension(element, direction, pos) -
      element[scrollProperties[direction].axisName];
    return CoreScroller.scroll(element, direction, amount);
  },

  // Is element scrollable and not the activated element? Used when discovering hints for
  // scrollable containers.
  isScrollableElement(element) {
    if (!activatedElement) {
      activatedElement = (getScrollingElement() && firstScrollableElement()) ||
        getScrollingElement();
    }
    return (element !== activatedElement) && isScrollableElement(element);
  },
};

function getSpecialScrollingElement() {
  const selector = specialScrollingElementMap[globalThis.location.host];
  if (selector) {
    return document.querySelector(selector);
  }
}

const specialScrollingElementMap = {
  "twitter.com": "div.permalink-container div.permalink[role=main]",
  "reddit.com": "#overlayScrollContainer",
  "new.reddit.com": "#overlayScrollContainer",
  "www.reddit.com": "#overlayScrollContainer",
  "web.telegram.org": ".MessageList",
};

globalThis.Scroller = Scroller;
