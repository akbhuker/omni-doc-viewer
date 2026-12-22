import { useEffect, useRef, type ReactElement, type RefObject } from 'react'
import { createOutlineTree } from '../core/viewer/outline'
import type { ViewerController } from '../core/viewer/types'

export interface OutlineProps {
  controllerRef: RefObject<ViewerController | null>
  /** Sidebar width in px. Default 240. */
  width?: number
  /** Accessible name of the sidebar and the tree. */
  label: string
  /** Move keyboard focus into the tree when it opens (the toolbar toggle does this). Read when the sidebar mounts. */
  autoFocus?: boolean
}

/** Sidebar with the document outline (table of contents), driven by the viewer controller. */
export function Outline({ controllerRef, width = 240, label, autoFocus = false }: OutlineProps): ReactElement {
  const ref = useRef<HTMLElement | null>(null)
  const focusOnMount = useRef(autoFocus)
  useEffect(() => {
    const el = ref.current
    const controller = controllerRef.current
    if (!el || !controller) return
    const tree = createOutlineTree(controller, { container: el, labels: { label } })
    // Not cleared here: StrictMode runs this effect twice at mount and the second tree must take focus too.
    if (focusOnMount.current) tree.focus()
    const settle = setTimeout(() => {
      focusOnMount.current = false
    }, 0)
    return () => {
      clearTimeout(settle)
      tree.destroy()
    }
  }, [controllerRef, label])
  return <aside ref={ref} className="odv-outline" role="complementary" aria-label={label} style={{ width }} />
}
