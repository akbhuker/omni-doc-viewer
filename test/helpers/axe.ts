import axe from 'axe-core'

export interface AxeFinding {
  id: string
  impact: string
  help: string
  /** Short selectors of the failing nodes (first few). */
  nodes: string[]
  count: number
}

/**
 * Run axe-core on `root` (or the whole page) in a real browser and return the violations in a compact form. Colour
 * contrast is included: it needs real layout, which is why this lives in the browser project.
 *
 * "Label in name" (WCAG 2.5.3, `label-content-name-mismatch`) is checked everywhere except on page thumbnails and
 * outline entries. Axe counts ALL text inside such an element as its visible label: a thumbnail contains a small copy
 * of the page (its whole text) and an outline entry that has children contains theirs, while their accessible names
 * ("Page 3", the entry's own title) are what a person sees as the label. The rule cannot tell the two apart.
 */
export async function runAxe(root: Element = document.body): Promise<AxeFinding[]> {
  const compact = (violations: axe.Result[]): AxeFinding[] =>
    violations.map((v) => ({
      id: v.id,
      impact: v.impact ?? 'minor',
      help: v.help,
      count: v.nodes.length,
      nodes: v.nodes.slice(0, 4).map((n) => n.target.join(' ') + ' :: ' + n.html.slice(0, 120)),
    }))
  const main = await axe.run(root, { resultTypes: ['violations'] })
  const found = compact(main.violations.filter((v) => v.id !== 'label-content-name-mismatch'))
  const labels = await axe.run(
    { include: [root as HTMLElement], exclude: [['.odv-thumb'], ['[role="treeitem"]']] },
    { resultTypes: ['violations'], runOnly: ['label-content-name-mismatch'] },
  )
  return [...found, ...compact(labels.violations)]
}

/** Only the findings that block assistive-technology users. */
export const blocking = (findings: AxeFinding[]): AxeFinding[] =>
  findings.filter((f) => f.impact === 'serious' || f.impact === 'critical')
