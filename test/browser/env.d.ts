// Vite `?url` asset imports used by the browser smoke tests.
declare module '*?url' {
  const url: string
  export default url
}

// `import.meta.glob` (Vite), used to load files that may not exist (the built `dist/`).
interface ImportMeta {
  glob<T = unknown>(pattern: string, options?: { query?: string; import?: string; eager?: boolean }): Record<string, () => Promise<T>>
}
