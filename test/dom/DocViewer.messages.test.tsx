import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import { createFakeRenderDocument } from '../helpers/fake-render'
import { DE } from '../helpers/messages'

const fake = createFakeRenderDocument({ pages: 2, outline: [{ title: '', level: 1, page: 1, children: [] }] })
vi.mock('../../src/core/render', () => ({
  renderDocument: (...args: unknown[]) => (fake.impl as any)(...args),
}))

import { DocViewer } from '../../src/react/DocViewer'
import { DEFAULT_LABELS } from '../../src/react/labels'
import { DEFAULT_MESSAGES } from '../../src/core/messages'

const bytes = new Uint8Array([0x25, 0x50, 0x44, 0x46])
const lastMessages = () => fake.impl.mock.calls.at(-1)![0].messages!

beforeEach(() => {
  fake.impl.mockClear()
})

describe('<DocViewer labels> carry the renderer messages', () => {
  it('has every renderer message among the default labels', () => {
    for (const key of Object.keys(DEFAULT_MESSAGES)) expect(DEFAULT_LABELS, key).toHaveProperty(key)
  })

  it('passes the renderer strings of `labels` to the renderer (and nothing else)', async () => {
    render(<DocViewer source={bytes} type="pdf" labels={{ csvData: 'CSV-Daten', toolbar: 'Navigation', locale: 'de' }} />)
    await waitFor(() => expect(fake.impl).toHaveBeenCalledTimes(1))
    expect(lastMessages().csvData).toBe('CSV-Daten')
    expect(lastMessages().locale).toBe('de')
    expect(lastMessages().imageAlt).toBe('Image document')
    expect('toolbar' in lastMessages()).toBe(false)
  })

  it('does not reload for new label objects or functions with the same text, nor for toolbar-only changes', async () => {
    const { rerender } = render(<DocViewer source={bytes} type="pdf" pagination labels={{ pageLabel: (p) => `Seite ${p}`, rowsShown: (a, b) => `${a}/${b}` }} />)
    await waitFor(() => expect(fake.impl).toHaveBeenCalledTimes(1))
    rerender(<DocViewer source={bytes} type="pdf" pagination labels={{ pageLabel: (p) => `Seite ${p}`, rowsShown: (a, b) => `${a}/${b}` }} />)
    rerender(<DocViewer source={bytes} type="pdf" pagination labels={{ pageLabel: (p) => `Seite ${p}`, rowsShown: (a, b) => `${a}/${b}`, search: 'Suchen', zoomIn: 'Vergrößern' }} />)
    await screen.findByLabelText('Vergrößern')
    expect(fake.impl).toHaveBeenCalledTimes(1)
  })

  it('reloads once when a renderer string really changes', async () => {
    const { rerender } = render(<DocViewer source={bytes} type="pdf" labels={{ hiddenSheet: 'Versteckt' }} />)
    await waitFor(() => expect(fake.impl).toHaveBeenCalledTimes(1))
    rerender(<DocViewer source={bytes} type="pdf" labels={{ hiddenSheet: 'Ausgeblendet' }} />)
    await waitFor(() => expect(fake.impl).toHaveBeenCalledTimes(2))
    expect(lastMessages().hiddenSheet).toBe('Ausgeblendet')
    rerender(<DocViewer source={bytes} type="pdf" labels={{ hiddenSheet: 'Ausgeblendet' }} />)
    expect(fake.impl).toHaveBeenCalledTimes(2)
  })

  it('translates the thumbnail sidebar through the same labels', async () => {
    render(<DocViewer source={bytes} type="pdf" pagination thumbnails={{ defaultOpen: true }} labels={{ pageLabel: DE.pageLabel }} />)
    await waitFor(() => expect(document.querySelectorAll('button.odv-thumb')).toHaveLength(2))
    expect(Array.from(document.querySelectorAll('button.odv-thumb')).map((b) => b.getAttribute('aria-label'))).toEqual(['[de] Page 1', '[de] Page 2'])
  })

  it('translates the outline sidebar through the same labels', async () => {
    render(<DocViewer source={bytes} type="pdf" pagination outline={{ defaultOpen: true }} labels={{ outlineUntitled: DE.outlineUntitled }} />)
    await waitFor(() => expect(screen.getByRole('treeitem').getAttribute('aria-label')).toBe('[de] Untitled'))
  })
})
