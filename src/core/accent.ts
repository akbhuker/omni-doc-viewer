/**
 * CSS values for the accent colour used as TEXT, as a FILL under white text, and as a focus ring. They follow the
 * integrator's `--odv-accent` (a brand colour set on the viewer or any ancestor) because they are computed where they
 * are used, not where the theme tokens are declared; and each can still be replaced by setting `--odv-accent-text`,
 * `--odv-accent-strong` or `--odv-focus` yourself.
 *
 * The defaults darken the accent (the light theme's #3b82f6 is only 3.7:1 on white, text needs 4.5:1), or lighten it
 * in the dark theme (`light-dark()` follows the theme's `color-scheme`). Needs `color-mix()` and `light-dark()`
 * (Chrome 123, Firefox 120, Safari 17.5), inside the browser floor of this library.
 */
export const ACCENT_TEXT =
  'var(--odv-accent-text,color-mix(in srgb,var(--odv-accent,#3b82f6) 70%,light-dark(#000,#fff)))'
export const ACCENT_STRONG = 'var(--odv-accent-strong,color-mix(in srgb,var(--odv-accent,#3b82f6) 70%,#000))'
export const FOCUS_RING = `var(--odv-focus,${ACCENT_TEXT})`
