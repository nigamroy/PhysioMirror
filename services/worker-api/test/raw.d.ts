/** `?raw` imports (Vite feature) — lets tests import migration SQL as a string. */
declare module '*?raw' {
  const content: string;
  export default content;
}
