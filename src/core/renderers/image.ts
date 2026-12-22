import { type Renderer } from '../types'
import { resolveMessages } from '../messages'

/** Sniff an image MIME type from the leading bytes (falls back to PNG). */
function imageMime(bytes: Uint8Array): string {
  if (bytes[0] === 0x89 && bytes[1] === 0x50) return 'image/png'
  if (bytes[0] === 0xff && bytes[1] === 0xd8) return 'image/jpeg'
  if (bytes[0] === 0x47 && bytes[1] === 0x49) return 'image/gif'
  if (bytes[0] === 0x42 && bytes[1] === 0x4d) return 'image/bmp'
  if (bytes[0] === 0x00 && bytes[1] === 0x00) return 'image/x-icon'
  if (bytes[0] === 0x52 && bytes[1] === 0x49) return 'image/webp' // RIFF…WEBP
  // ftyp…avif
  if (bytes[4] === 0x66 && bytes[5] === 0x74 && bytes[6] === 0x79 && bytes[7] === 0x70)
    return 'image/avif'
  // Text-ish → assume SVG.
  if (bytes[0] === 0x3c || bytes[0] === 0xef) return 'image/svg+xml'
  return 'image/png'
}

/**
 * Render a raster or vector image. The bytes are wrapped in a Blob URL (so even
 * large images aren't base64-inflated) and shown centered, scaled to fit.
 */
export const render: Renderer = async ({ container, bytes, filename, signal, options }) => {
  const blob = new Blob([bytes.slice()], { type: imageMime(bytes) })
  const url = URL.createObjectURL(blob)

  const wrapper = document.createElement('div')
  wrapper.className = 'odv-image'
  wrapper.style.display = 'flex'
  wrapper.style.justifyContent = 'center'
  wrapper.style.justifyContent = 'safe center' // keep a zoomed image's left edge scrollable
  wrapper.style.alignItems = 'flex-start'
  wrapper.style.padding = '12px'

  const img = document.createElement('img')
  img.className = 'odv-image-img'
  img.src = url
  img.alt = options.alt ?? filename ?? resolveMessages(options.messages).imageAlt
  img.style.maxWidth = 'var(--odv-page-max-width, 100%)'
  img.style.height = 'auto'
  img.style.boxShadow = 'var(--odv-page-shadow, 0 1px 4px rgba(0,0,0,0.18))'
  wrapper.appendChild(img)
  container.appendChild(wrapper)

  // A blob <img> isn't decoded when we return, so its size would read 0 and
  // fit-width / 'auto' zoom couldn't work. A broken image must not fail the
  // render (the browser shows its own broken-image glyph), so swallow errors.
  if (typeof img.decode === 'function') {
    try {
      await Promise.race([
        img.decode(),
        new Promise<never>((_, reject) => {
          if (signal?.aborted) reject(new DOMException('Aborted', 'AbortError'))
          signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')), { once: true })
        }),
      ])
    } catch (err) {
      if (signal?.aborted) {
        URL.revokeObjectURL(url)
        wrapper.remove()
        throw err
      }
    }
  }

  return {
    type: 'image',
    meta: { type: 'image', pageCount: 1 },
    pages: [img],
    getText: async () => '',
    destroy() {
      URL.revokeObjectURL(url)
      container.replaceChildren()
    },
  }
}
