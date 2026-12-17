// Minimal chrome API stubs for unit tests which run under Deno without a browser.
export function withPromise(fn) {
  return function (...args) {
    return Promise.resolve(fn.apply(this, args));
  };
}

globalThis.chrome = {
  runtime: {
    id: "test-extension",
    getURL(path) {
      return path;
    },
    onMessage: {
      addListener() {
        return true;
      },
    },
  },
  tabs: {
    sendMessage() {
      return Promise.resolve();
    },
  },
  webNavigation: {
    getAllFrames() {
      return Promise.resolve([{ frameId: 0 }]);
    },
  },
};
