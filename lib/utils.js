// Small utilities shared by Vimium's remaining code and tests.

if (globalThis.forTrusted == null) {
  globalThis.forTrusted = (handler) => {
    return function (event) {
      if (event && event.isTrusted) {
        return handler.apply(this, arguments);
      }
      return true;
    };
  };
}

const Utils = {
  debug: false,

  debugLog() {
    if (this.debug) {
      console.log.apply(console, arguments);
    }
  },

  setTimeout(ms, func) {
    return setTimeout(func, ms);
  },

  nextTick(func) {
    return this.setTimeout(0, func);
  },

  promiseWithTimeout(promise, ms) {
    const timeoutPromise = new Promise((_resolve, reject) => {
      setTimeout(() => reject(new Error(`Promise timed out after ${ms}ms.`)), ms);
    });
    return Promise.race([promise, timeoutPromise]);
  },

  makeIdempotent(func) {
    let result;
    let called = false;
    return function (...args) {
      if (!called) {
        called = true;
        result = func.apply(this, args);
      }
      return result;
    };
  },

  assert(expression, ...messages) {
    console.assert.apply(console, [expression].concat(messages));
    if (!expression) {
      throw new Error(messages.join(" "));
    }
  },
};

globalThis.Utils = Utils;
