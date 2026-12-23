// Vite's `?raw` import of a file as text, declared here rather than pulling in all
// of `vite/client`.
declare module "*?raw" {
  const content: string;
  export default content;
}
