/**
 * The colour behind unfilled cells (`--odv-surface`) in the current theme, as `#rrggbb`.
 *
 * Font colours are checked against it in JS, so it has to follow the theme: the
 * value is read once from computed style (through a probe element, so any CSS colour
 * syntax comes back as `rgb()`) and read again when the theme can have changed.
 */

const FALLBACK = '#ffffff'

const hex2 = (n: number): string => Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, '0')

/** `#rrggbb` from a computed `rgb()` / `rgba()` / `color(srgb ...)` value, or undefined. */
export function parseComputedColor(value: string): string | undefined {
  const rgb = /^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)/.exec(value)
  if (rgb) return `#${hex2(Number(rgb[1]))}${hex2(Number(rgb[2]))}${hex2(Number(rgb[3]))}`
  const srgb = /^color\(\s*srgb\s+([\d.]+)\s+([\d.]+)\s+([\d.]+)/.exec(value)
  if (srgb) return `#${hex2(Number(srgb[1]) * 255)}${hex2(Number(srgb[2]) * 255)}${hex2(Number(srgb[3]) * 255)}`
  return undefined
}

export interface SurfaceColor {
  /** `#rrggbb` behind unfilled cells right now. */
  read(): string
  destroy(): void
}

/** `onChange` runs when the surface colour changed (theme switch, system dark mode flipping). */
export function createSurfaceColor(host: HTMLElement, onChange: () => void): SurfaceColor {
  let cached: string | undefined
  let observer: MutationObserver | undefined
  let media: MediaQueryList | undefined

  const measure = (): string | undefined => {
    const probe = document.createElement('span')
    probe.style.display = 'none'
    probe.style.backgroundColor = 'var(--odv-surface, #fff)'
    host.appendChild(probe)
    try {
      return parseComputedColor(getComputedStyle(probe).backgroundColor)
    } finally {
      probe.remove()
    }
  }

  const changed = (): void => {
    const before = cached
    cached = undefined
    if (read() !== before) onChange()
  }

  function watch(): void {
    if (observer || typeof MutationObserver !== 'function') return
    observer = new MutationObserver(changed)
    // The theme is an attribute (or class, or custom property) on the viewer or any ancestor of it.
    for (let el: Element | null = host; el; el = el.parentElement ?? (el.getRootNode() as ShadowRoot).host ?? null) {
      observer.observe(el, { attributes: true, attributeFilter: ['data-odv-theme', 'data-theme', 'class', 'style'] })
    }
    media = typeof matchMedia === 'function' ? matchMedia('(prefers-color-scheme: dark)') : undefined
    media?.addEventListener?.('change', changed)
  }

  function read(): string {
    if (cached) return cached
    if (!host.isConnected) return FALLBACK // not laid out yet: try again later
    // A colour that cannot be read (no CSS engine) is remembered as the fallback, so the probe runs once.
    cached = measure() ?? FALLBACK
    watch()
    return cached
  }

  return {
    read,
    destroy() {
      observer?.disconnect()
      media?.removeEventListener?.('change', changed)
      observer = undefined
      cached = undefined
    },
  }
}
