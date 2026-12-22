import { useEffect, useRef, type ReactElement, type RefObject } from 'react'
import { createThumbnailStrip } from '../core/viewer/thumbnails'
import type { ViewerController } from '../core/viewer/types'

export interface ThumbnailsProps {
  controllerRef: RefObject<ViewerController | null>
  width?: number
  label: string
  pageLabel: (page: number) => string
  /** Accessible name of the list inside the sidebar. Default: the controller's `thumbnailsLabel` message. */
  listLabel?: string
  /** Move keyboard focus into the list when it opens (the toolbar toggle does this). Read when the sidebar mounts. */
  autoFocus?: boolean
}

/** Sidebar of page thumbnails driven by the viewer controller. */
export function Thumbnails({ controllerRef, width = 120, label, pageLabel, listLabel, autoFocus = false }: ThumbnailsProps): ReactElement {
  const ref = useRef<HTMLElement | null>(null)
  // An inline `pageLabel={(p) => ...}` is a new function on every render: read it through a ref, and rebuild the strip
  // only when what it SAYS changes, not when its identity does (a rebuild would drop the keyboard focus).
  const labelFn = useRef(pageLabel)
  useEffect(() => {
    labelFn.current = pageLabel
  })
  const labelKey = `${pageLabel(1)}|${pageLabel(2)}`
  const focusOnMount = useRef(autoFocus)
  useEffect(() => {
    const el = ref.current
    const controller = controllerRef.current
    if (!el || !controller) return
    const strip = createThumbnailStrip(controller, { container: el, width, label: (p) => labelFn.current(p), listLabel })
    // Not cleared here: StrictMode runs this effect twice at mount and the second strip must take focus too.
    if (focusOnMount.current) strip.focus()
    const settle = setTimeout(() => {
      focusOnMount.current = false
    }, 0)
    return () => {
      clearTimeout(settle)
      strip.destroy()
    }
  }, [controllerRef, width, labelKey, listLabel])
  return <aside ref={ref} className="odv-thumbs" role="complementary" aria-label={label} style={{ width: width + 28 }} />
}
