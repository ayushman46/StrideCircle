import { useEffect, useState } from 'react'

/**
 * The width of an element in px, kept up to date as it changes: a drawing's stage when the window is resized, a
 * label when its font arrives. Null until it has been measured once, so the first drawing must not depend on it.
 * Works for SVG text too, where the width is that of the words.
 */
export function useWidth(ref) {
  const [width, setWidth] = useState(null)
  useEffect(() => {
    const node = ref.current
    if (!node || typeof ResizeObserver === 'undefined') return undefined
    const read = () => {
      const next = typeof node.getComputedTextLength === 'function' ? node.getComputedTextLength() : node.clientWidth
      if (next > 0) setWidth(Math.round(next * 10) / 10)
    }
    const watcher = new ResizeObserver(read)
    watcher.observe(node)
    // A font that arrives late changes the width of words without resizing anything a watcher can see everywhere.
    document.fonts?.ready.then(read)
    return () => watcher.disconnect()
  }, [ref])
  return width
}
