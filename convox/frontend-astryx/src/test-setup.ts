// jsdom lacks window.matchMedia — Astryx useMediaQuery requires it.
if (!window.matchMedia) {
  Object.defineProperty(window, 'matchMedia', {
    writable: true,
    value: (query: string) => ({
      matches: false,
      media: query,
      onchange: null,
      addListener: () => {},
      removeListener: () => {},
      addEventListener: () => {},
      removeEventListener: () => {},
      dispatchEvent: () => false,
    }),
  });
}

// jsdom lacks HTMLDialogElement.showModal/close — Astryx Dialog drives the
// native <dialog> element. Minimal no-op ponyfill so dialog tests mount.
if (
  typeof HTMLDialogElement !== 'undefined' &&
  typeof HTMLDialogElement.prototype.showModal !== 'function'
) {
  HTMLDialogElement.prototype.showModal = function (this: HTMLDialogElement) {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close = function (this: HTMLDialogElement) {
    this.removeAttribute('open');
  };
}
if (!window.CSS?.escape) {
  // minimal ponyfill for the smoke test
  (window as unknown as { CSS: { escape: (s: string) => string } }).CSS = {
    ...window.CSS,
    escape: (s: string) => s.replace(/[^a-zA-Z0-9_-]/g, (c) => `\\${c}`),
  };
}