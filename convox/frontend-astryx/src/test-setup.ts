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

// CSS.escape used by some Astryx utilities.
if (!window.CSS?.escape) {
  // minimal ponyfill for the smoke test
  (window as unknown as { CSS: { escape: (s: string) => string } }).CSS = {
    ...window.CSS,
    escape: (s: string) => s.replace(/[^a-zA-Z0-9_-]/g, (c) => `\\${c}`),
  };
}