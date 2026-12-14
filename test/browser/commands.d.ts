// Types for the commands registered in vitest.config.ts (`browser.commands`), so the tests can call
// `commands.emulateMedia(...)` from 'vitest/browser'.
import 'vitest/browser'

declare module 'vitest/browser' {
  interface BrowserCommands {
    emulateMedia: (media: 'print' | 'screen' | null) => Promise<void>
  }
}
