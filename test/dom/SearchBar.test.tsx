import { describe, it, expect, vi } from 'vitest'
import { render, screen, fireEvent, act } from '@testing-library/react'
import { SearchBar } from '../../src/react/SearchBar'
import type { ViewerSearchState } from '../../src/core/viewer/types'

const base: ViewerSearchState = { query: '', status: 'idle', total: 0, current: 0, caseSensitive: false, wholeWord: false }

describe('<SearchBar>', () => {
  it('debounces typing into a single onQuery call', () => {
    vi.useFakeTimers()
    try {
      const onQuery = vi.fn()
      render(<SearchBar state={base} onQuery={onQuery} onNext={() => {}} onPrev={() => {}} onClose={() => {}} />)
      const input = screen.getByRole('searchbox') as HTMLInputElement
      fireEvent.change(input, { target: { value: 'f' } })
      fireEvent.change(input, { target: { value: 'fo' } })
      fireEvent.change(input, { target: { value: 'fox' } })
      expect(onQuery).not.toHaveBeenCalled()
      act(() => {
        vi.advanceTimersByTime(250)
      })
      expect(onQuery).toHaveBeenCalledTimes(1)
      expect(onQuery).toHaveBeenCalledWith('fox')
    } finally {
      vi.useRealTimers()
    }
  })

  it('shows the match position and navigates with Enter / Shift+Enter / buttons', () => {
    const onNext = vi.fn()
    const onPrev = vi.fn()
    render(
      <SearchBar
        state={{ ...base, query: 'fox', status: 'done', total: 27, current: 3 }}
        onQuery={() => {}}
        onNext={onNext}
        onPrev={onPrev}
        onClose={() => {}}
      />,
    )
    expect(screen.getByText('3 / 27')).toBeTruthy()
    const input = screen.getByRole('searchbox')
    fireEvent.keyDown(input, { key: 'Enter' })
    expect(onNext).toHaveBeenCalledTimes(1)
    fireEvent.keyDown(input, { key: 'Enter', shiftKey: true })
    expect(onPrev).toHaveBeenCalledTimes(1)
    fireEvent.click(screen.getByLabelText('Next match'))
    fireEvent.click(screen.getByLabelText('Previous match'))
    expect(onNext).toHaveBeenCalledTimes(2)
    expect(onPrev).toHaveBeenCalledTimes(2)
  })

  it('says when nothing matched and closes on Escape', () => {
    const onClose = vi.fn()
    render(
      <SearchBar
        state={{ ...base, query: 'zzz', status: 'done', total: 0, current: 0 }}
        onQuery={() => {}}
        onNext={() => {}}
        onPrev={() => {}}
        onClose={onClose}
      />,
    )
    expect(screen.getByText('No matches')).toBeTruthy()
    fireEvent.keyDown(screen.getByRole('searchbox'), { key: 'Escape' })
    expect(onClose).toHaveBeenCalled()
  })

  describe('match case / whole word toggles', () => {
    it('renders only when onOptionsChange is given (the props stay optional)', () => {
      const { unmount } = render(
        <SearchBar state={base} onQuery={() => {}} onNext={() => {}} onPrev={() => {}} onClose={() => {}} />,
      )
      expect(screen.queryByLabelText('Match case')).toBeNull()
      expect(screen.queryByLabelText('Whole word')).toBeNull()
      unmount()
      render(
        <SearchBar state={base} onQuery={() => {}} onNext={() => {}} onPrev={() => {}} onClose={() => {}} onOptionsChange={() => {}} />,
      )
      expect(screen.getByLabelText('Match case')).toBeTruthy()
      expect(screen.getByLabelText('Whole word')).toBeTruthy()
    })

    it('reflects the state with aria-pressed and is-active', () => {
      render(
        <SearchBar
          state={{ ...base, caseSensitive: true }}
          onQuery={() => {}}
          onNext={() => {}}
          onPrev={() => {}}
          onClose={() => {}}
          onOptionsChange={() => {}}
        />,
      )
      const matchCase = screen.getByLabelText('Match case')
      const wholeWord = screen.getByLabelText('Whole word')
      expect(matchCase.getAttribute('aria-pressed')).toBe('true')
      expect(matchCase.classList.contains('is-active')).toBe(true)
      expect(wholeWord.getAttribute('aria-pressed')).toBe('false')
      expect(wholeWord.classList.contains('is-active')).toBe(false)
    })

    it('re-runs the current query at once, flushing the pending debounce', () => {
      vi.useFakeTimers()
      try {
        const onQuery = vi.fn()
        const onOptionsChange = vi.fn()
        render(
          <SearchBar
            state={{ ...base, wholeWord: true }}
            onQuery={onQuery}
            onNext={() => {}}
            onPrev={() => {}}
            onClose={() => {}}
            onOptionsChange={onOptionsChange}
          />,
        )
        fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'fox' } })
        fireEvent.click(screen.getByLabelText('Match case'))
        // The typed text is searched immediately with the new options ...
        expect(onOptionsChange).toHaveBeenCalledTimes(1)
        expect(onOptionsChange).toHaveBeenCalledWith({ caseSensitive: true, wholeWord: true }, 'fox')
        // ... and the debounced plain query no longer fires.
        act(() => {
          vi.advanceTimersByTime(500)
        })
        expect(onQuery).not.toHaveBeenCalled()

        fireEvent.click(screen.getByLabelText('Whole word'))
        expect(onOptionsChange).toHaveBeenLastCalledWith({ caseSensitive: false, wholeWord: false }, 'fox')
      } finally {
        vi.useRealTimers()
      }
    })

    it('uses translated labels', () => {
      render(
        <SearchBar
          state={base}
          onQuery={() => {}}
          onNext={() => {}}
          onPrev={() => {}}
          onClose={() => {}}
          onOptionsChange={() => {}}
          labels={{ matchCase: 'Groß-/Kleinschreibung', wholeWord: 'Ganzes Wort' }}
        />,
      )
      expect(screen.getByLabelText('Groß-/Kleinschreibung')).toBeTruthy()
      expect(screen.getByLabelText('Ganzes Wort')).toBeTruthy()
    })
  })
})
