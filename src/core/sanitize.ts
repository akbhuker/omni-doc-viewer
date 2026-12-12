/**
 * Lazily load DOMPurify and prove that it works here before trusting it.
 *
 * `DOMPurify.isSupported` only checks that a few DOM APIs exist. In some
 * non-browser DOMs (e.g. happy-dom) it is true although `sanitize()` returns
 * the markup untouched, so a known-bad snippet is run through it first.
 *
 * @throws when DOMPurify can't be loaded or doesn't sanitize.
 */
export async function loadSanitizer(): Promise<typeof import('dompurify').default> {
  const DOMPurify = (await import('dompurify')).default
  const probe = DOMPurify.isSupported ? DOMPurify.sanitize('<b>ok</b><img src="x" onerror="x"><script>x</script>') : ''
  if (!probe.includes('ok') || /onerror|<script/i.test(probe)) {
    throw new Error('DOMPurify does not work in this environment')
  }
  return DOMPurify
}
