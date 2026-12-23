// The one member of Vite's `import.meta` the renderer reads for hot-module
// replacement. Declared locally so the project keeps its existing
// `ImportMeta` conventions rather than pulling in all of `vite/client`; the
// environment variables are declared in `utils/apiweaveClient.ts`.
interface ImportMeta {
  readonly hot?: {
    dispose(callback: () => void): void;
  };
}
