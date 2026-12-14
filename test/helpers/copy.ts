/** What a user copying the current selection would get: the app's own copy handler wins, else the browser's text. */
export function copiedText(): string {
  const ev = new ClipboardEvent('copy', { clipboardData: new DataTransfer(), bubbles: true, cancelable: true })
  document.body.dispatchEvent(ev)
  // Read `ev.clipboardData`, not the DataTransfer passed in: Firefox hands handlers a copy of it.
  return ev.defaultPrevented ? ev.clipboardData!.getData('text/plain') : getSelection()!.toString()
}
