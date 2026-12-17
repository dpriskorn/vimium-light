// A small, lazily-created status HUD rendered in a shadow root so page styles cannot affect it.
const STATUS_TIMEOUT_MS = 2000;

const StatusBar = {
  timeoutMs: STATUS_TIMEOUT_MS,
  host: null,
  shadow: null,
  textEl: null,
  hideTimer: null,

  ensure() {
    if (this.host && this.host.isConnected) {
      return true;
    }
    if (!document.documentElement) {
      return false;
    }

    const host = document.createElement("vimium-status-hud");
    host.id = "vimium-status-hud";
    const setImportant = (name, value) => host.style.setProperty(name, value, "important");
    setImportant("position", "fixed");
    setImportant("left", "50%");
    setImportant("bottom", "20px");
    setImportant("transform", "translateX(-50%)");
    setImportant("z-index", "2147483647");
    setImportant("pointer-events", "none");
    setImportant("display", "none");
    setImportant("margin", "0");
    setImportant("padding", "0");
    setImportant("border", "0");
    setImportant("background", "transparent");
    setImportant("width", "auto");
    setImportant("height", "auto");

    const shadow = host.attachShadow({ mode: "open" });
    const style = document.createElement("style");
    style.textContent = `
      :host {
        all: initial;
      }
      .status {
        box-sizing: border-box;
        max-width: min(80vw, 560px);
        padding: 7px 12px;
        border-radius: 7px;
        background: rgba(24, 24, 27, 0.92);
        color: #fff;
        box-shadow: 0 4px 16px rgba(0, 0, 0, 0.32);
        font: 13px/1.45 -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
        text-align: center;
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
        user-select: none;
        -webkit-user-select: none;
      }
      @media (forced-colors: active) {
        .status {
          color: CanvasText;
          background: Canvas;
          border: 1px solid CanvasText;
        }
      }
    `;
    const textEl = document.createElement("div");
    textEl.className = "status";
    textEl.setAttribute("role", "status");
    textEl.setAttribute("aria-live", "polite");
    textEl.setAttribute("aria-atomic", "true");
    shadow.appendChild(style);
    shadow.appendChild(textEl);
    document.documentElement.appendChild(host);

    this.host = host;
    this.shadow = shadow;
    this.textEl = textEl;
    return true;
  },

  show(text, { persistent = false, timeout = STATUS_TIMEOUT_MS } = {}) {
    this.clearTimer();
    if (!this.ensure()) {
      return;
    }
    this.textEl.textContent = text;
    this.host.style.setProperty("display", "block", "important");
    if (!persistent) {
      this.hideTimer = setTimeout(() => this.hide(), timeout);
    }
  },

  hide() {
    this.clearTimer();
    if (this.host) {
      this.host.remove();
    }
    this.host = null;
    this.shadow = null;
    this.textEl = null;
  },

  clearTimer() {
    if (this.hideTimer != null) {
      clearTimeout(this.hideTimer);
      this.hideTimer = null;
    }
  },
};

globalThis.StatusBar = StatusBar;
globalThis.STATUS_TIMEOUT_MS = STATUS_TIMEOUT_MS;
