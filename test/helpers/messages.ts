import { DEFAULT_MESSAGES, type RenderMessages } from '../../src/core/messages'

/**
 * A complete "translation": every default string wrapped in `[de] …`, so a test can tell a translated
 * message from an English one and a new key cannot be forgotten (see test/unit/messages.test.ts).
 */
export const DE: RenderMessages = Object.fromEntries(
  Object.entries(DEFAULT_MESSAGES).map(([key, value]) => [
    key,
    typeof value === 'function' ? (...args: unknown[]) => `[de] ${(value as (...a: unknown[]) => string)(...args)}` : `[de] ${value}`,
  ]),
) as unknown as RenderMessages
DE.rowsShown = (shown, total, locale) => `[de] ${shown.toLocaleString(locale)} von ${total.toLocaleString(locale)} Zeilen`
